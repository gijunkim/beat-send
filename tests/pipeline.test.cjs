const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { deliveryService } = require('../dist/application/delivery-service')
const { order, fixture, pdf, code, read, receipt, write } = require('./fixtures.cjs')
const { LICENSE_TIERS } = require('../dist/config/licenses')
function scenario(t, opts = {}) {
  const f = fixture(t)
  const events = []
  const drive = {
    async ensureBeatFolder() { events.push('folder'); return 'folder-id' },
    async findFileByName(parent,name) {
      events.push(['find',name])
      return opts.collision ? { name,id:'old',sha256Checksum:'bad' } : null
    },
    async uploadFile(parent,name,file,type) {
      events.push(['upload',name,type])
      opts.onUpload?.()
      return { id:path.basename(file).split('.')[0],name,sha256Checksum:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
    },
    async publishPublicRead(id) {
      events.push(['publish',id])
      opts.onPublish?.()
      if (opts.permissionFailure) throw Error('denied')
    },
  }
  const service = deliveryService(f.p,{
    drive,
    beats: { async acquire(name,kinds) { events.push(['acquire',...kinds]); return f.sources } },
    render: async data => {
      events.push(['render',data.invoiceNumber])
      if (opts.renderFailure) throw Error('render failed')
      return pdf
    },
    mail: () => ({ async sendEmail(data) {
      assert.equal(f.ledger().receipts[0].status,'sending')
      assert.equal(data.to,order.customerEmail)
      assert.deepEqual(data.pdf,opts.expectedPdf ?? pdf)
      events.push(['mail',data])
      if (opts.breakHistory) fs.writeFileSync(f.file('history'),'{')
      return receipt(data)
    } }),
  })
  return { ...f,events,...service }
}
const approve = (f,d) => f.approveDelivery(d.draftId,d.approvalDigest.slice(0,16),true)
for (const [licenseType,prefix] of [['WAV','WV'],['TRACKOUT','TR'],['UNLIMITED','UL']]) {
  test(`${licenseType} plan → preview → approval → dry run → send once, exact assets only`, async t => {
    const f = scenario(t)
    const input = { ...order,licenseType,wav:f.sources.wav,...(licenseType === 'WAV' ? {} : { stems:f.sources.stems }) }
    const before = f.snapshot()
    assert.equal(f.planDelivery(input).catalogMatch,true)
    assert.deepEqual(f.snapshot(),before)
    assert.deepEqual(f.events,[])
    const d = await f.prepareDelivery(input)
    assert(d.approvalRequired && !d.emailSubmitted)
    const dir = path.dirname(d.previewHtmlPath)
    assert.equal(fs.statSync(dir).mode & 0o777,0o700)
    for (const n of fs.readdirSync(dir)) assert.equal(fs.statSync(path.join(dir,n)).mode & 0o777,0o600)
    const preview = fs.readFileSync(d.previewHtmlPath,'utf8')
    assert(preview.includes('default-src \'none\'') && preview.includes('<audio') && preview.includes(d.approvalDigest))
    assert.equal(fs.existsSync(path.join(dir,'stems.zip')),licenseType !== 'WAV')
    assert(!fs.existsSync(path.join(dir,'approval.json')))
    assert.deepEqual(read(f.file('counter')).counters,{ WV:4,TR:0,UL:0 })
    assert.equal(f.events.length,1)
    assert(f.events[0][1].startsWith('PREVIEW-'+prefix+'-'))
    await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_REQUIRED'))
    await assert.rejects(f.approveDelivery(d.draftId,d.approvalDigest,false),code('APPROVAL_REQUIRED'))
    await assert.rejects(f.approveDelivery(d.draftId,'f'.repeat(64),true),code('APPROVAL_STALE'))
    await approve(f,d)
    const after = f.snapshot()
    const dry = await f.sendApprovedDelivery(d.draftId,{ dryRun:true })
    assert(!dry.emailSubmitted && dry.approved)
    assert.deepEqual(f.snapshot(),after)
    assert.equal(f.events.length,1)
    const sent = await f.sendApprovedDelivery(d.draftId)
    assert(sent.emailSubmitted && sent.invoiceNumber.startsWith(prefix))
    assert.equal(f.ledger().receipts[0].invoiceNumber,sent.invoiceNumber)
    assert.equal(f.history().deliveries[0].messageId,sent.messageId)
    const mail = f.events.at(-1)[1]
    assert(mail.html.includes(sent.invoiceNumber) && mail.text.includes('https://drive.google.com/'))
    assert.equal(mail.html.includes('STEMS'),licenseType !== 'WAV')
    assert.deepEqual(f.events.filter(e => e[0] === 'publish').map(e => e[1]),licenseType === 'WAV' ? ['beat'] : ['beat','stems'])
    assert.equal((await f.status(d.draftId)).sent.invoiceNumber,sent.invoiceNumber)
    await assert.rejects(f.sendApprovedDelivery(d.draftId),code('ALREADY_DELIVERED'))
    assert.equal(f.events.filter(e => e[0] === 'mail').length,1)
  })
}
test('tampering blocks before approval and again before any Drive or SMTP work', async t => {
  const f = scenario(t)
  const d = await f.prepareDelivery(order)
  assert.deepEqual(f.events[0],['acquire','wav'])
  const dir = path.dirname(d.previewHtmlPath)
  const file = path.join(dir,'draft.json'), original = fs.readFileSync(file)
  const data = read(file); data.order.price++
  write(file,data)
  await assert.rejects(approve(f,d),code('APPROVAL_STALE'))
  fs.writeFileSync(file,original)
  await approve(f,d)
  for (const name of ['beat.wav','email.html','email.txt','license-preview.pdf','preview.html','approval.json',
    path.join(f.p.templatesDir,LICENSE_TIERS.WAV.docxTemplate)]) {
    const item = path.resolve(dir,name), old = fs.readFileSync(item)
    fs.appendFileSync(item,'tamper')
    await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_STALE'))
    fs.writeFileSync(item,old)
  }
  assert.equal(f.events.length,2)
  assert.equal(f.ledger().receipts.length,0)
})
test('WAV rejects explicit stems and invalid local audio. Missing entitled stems alone are fetched', async t => {
  const f = scenario(t)
  await assert.rejects(f.prepareDelivery({ ...order,...f.sources }),code('INVALID_INPUT'))
  await assert.rejects(f.prepareDelivery({ ...order,wav:f.sources.stems }),code('ASSET_INVALID'))
  await f.prepareDelivery({ ...order,licenseType:'TRACKOUT',wav:f.sources.wav })
  assert.deepEqual(f.events[0],['acquire','stems'])
})
test('same-name content mismatch never publishes, permission failure never sends, retry works', async t => {
  const opts = { collision:true }
  const f = scenario(t,opts)
  const d = await f.prepareDelivery(order)
  await approve(f,d)
  await assert.rejects(f.sendApprovedDelivery(d.draftId),code('ASSET_INVALID'))
  assert(!f.events.some(e => e[0] === 'publish'))
  opts.collision = false; opts.permissionFailure = true
  await assert.rejects(f.sendApprovedDelivery(d.draftId))
  assert.equal(f.ledger().receipts[0].status,'failed_pre_send')
  assert(!f.events.some(e => e[0] === 'mail'))
  opts.permissionFailure = false
  assert((await f.sendApprovedDelivery(d.draftId)).emailSubmitted)
})
test('history write failure after acceptance reports repair and preserves sent receipt', async t => {
  const f = scenario(t,{ breakHistory:true })
  const d = await f.prepareDelivery(order)
  await approve(f,d)
  const result = await f.sendApprovedDelivery(d.draftId)
  assert.equal(result.warning,'HISTORY_REPAIR_REQUIRED')
  assert.equal(result.emailSubmitted,true)
  assert.equal(f.ledger().receipts[0].status,'sent')
  await assert.rejects(f.sendApprovedDelivery(d.draftId),code('ALREADY_DELIVERED'))
})

test('final rendering failure prevents Drive work and SMTP', async t => {
  const opts = {}
  const f = scenario(t,opts)
  const d = await f.prepareDelivery({ ...order,wav:f.sources.wav })
  await approve(f,d)
  opts.renderFailure = true
  await assert.rejects(f.sendApprovedDelivery(d.draftId),/render failed/)
  assert.deepEqual(f.events.map(e => e[0]),['render','render'])
  assert.equal(f.ledger().receipts[0].status,'failed_pre_send')
})
for (const phase of ['onUpload','onPublish']) {
  test('approval change during '+phase+' blocks further permissions and SMTP', async t => {
    const opts = {}
    const f = scenario(t,opts)
    const d = await f.prepareDelivery({ ...order,licenseType:'TRACKOUT',...f.sources })
    await approve(f,d)
    opts[phase] = () => fs.writeFileSync(path.join(path.dirname(d.previewHtmlPath),'approval.json'),'{}')
    await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_STALE'))
    assert.equal(f.events.filter(e => e[0] === 'publish').length,phase === 'onUpload' ? 0 : 1)
    assert(!f.events.some(e => e[0] === 'mail'))
  })
}
test('approval covers future fields and preserves array order independently of object key order', () => {
  const { computeApprovalDigest: digest } = require('../dist/application/draft-store')
  const a = { order, assets:['wav','stems'], future:1 }
  assert.equal(digest(a),digest({ future:1, assets:a.assets, order, approvalDigest:'ignored' }))
  assert.notEqual(digest(a),digest({ ...a, future:2 }))
  assert.notEqual(digest(a),digest({ ...a, order:{ ...order, future:'added' } }))
  assert.notEqual(digest(a),digest({ ...a, assets:['stems','wav'] }))
})

test('a reviewed PDF reaches SMTP unchanged even when the producer replaces the original', async t => {
  const expectedPdf = require('../dist/application/demo-assets').demoPdf()
  const f = scenario(t,{expectedPdf,renderFailure:true})
  fs.rmSync(f.p.templatesDir,{recursive:true})
  const file = path.join(f.root,'license.pdf')
  fs.writeFileSync(file,expectedPdf)
  const d = await f.prepareDelivery({...order,wav:f.sources.wav,licensePdf:file})
  await approve(f,d)
  fs.writeFileSync(file,'unrelated')
  assert.equal((await f.sendApprovedDelivery(d.draftId)).emailSubmitted,true)
  assert(!f.events.some(event => event[0] === 'render'))
  const upload = f.events.find(event => event[0] === 'upload')
  assert.equal(upload[1],order.beatName + ' (Prod. Studio Iris).wav')
  assert.equal(f.history().deliveries[0].currency,'KRW')
})
test('tampering with a copied PDF or changing a private producer profile stops a live send',async t => {
  const f = scenario(t)
  const file = path.join(f.root,'license.pdf')
  const original = require('../dist/application/demo-assets').demoPdf()
  fs.writeFileSync(file,original)
  const d = await f.prepareDelivery({...order,wav:f.sources.wav,licensePdf:file})
  await approve(f,d)
  const copy = path.join(path.dirname(d.previewHtmlPath),'license-preview.pdf')
  fs.appendFileSync(copy,'change')
  await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_STALE'))
  fs.writeFileSync(copy,original)
  const profile = read(f.p.profilePath)
  for (const change of [{name:'Other Producer'}, {terms:{}}, {currency:'USD'}, {language:'en'}]) {
    write(f.p.profilePath,{...profile,...change})
    await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_STALE'))
  }
  assert.deepEqual(f.events,[])
  assert.deepEqual(f.ledger().receipts,[])
})
test('supplied PDFs must be bounded regular files with a PDF header and end marker',async t => {
  const f = scenario(t)
  const file = path.join(f.root,'license.pdf')
  const prepare = () => f.prepareDelivery({...order,wav:f.sources.wav,licensePdf:file})
  for (const content of ['garbage%%EOF','%PDF-1.7 truncated']) {
    fs.writeFileSync(file,content)
    await assert.rejects(prepare(),code('ASSET_INVALID'))
  }
  fs.truncateSync(file,16*1024*1024)
  await assert.rejects(prepare(),code('INVALID_INPUT'))
  fs.unlinkSync(file)
  fs.symlinkSync(f.sources.wav,file)
  await assert.rejects(prepare(),code('INVALID_INPUT'))
  assert.deepEqual(f.events,[])
  assert.deepEqual(fs.readdirSync(path.join(f.p.dataDir,'drafts')),[])
})
test('a profile change leaves the completed order receipt available for reconciliation',async t => {
  const f = scenario(t)
  const d = await f.prepareDelivery(order)
  await approve(f,d)
  const sent = await f.sendApprovedDelivery(d.draftId)
  write(f.p.profilePath,{...read(f.p.profilePath),currency:'GBP'})
  const result = await f.status(d.draftId)
  assert.equal(result.messageId,sent.messageId)
  assert.equal(result.orderStatus,'sent')
  assert.equal(result.stale,true)
  assert.equal(result.approved,false)
  await assert.rejects(f.sendApprovedDelivery(d.draftId),code('APPROVAL_STALE'))
  assert.equal(f.events.filter(e => e[0] === 'mail').length,1)
})

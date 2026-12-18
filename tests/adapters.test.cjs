const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { fixture, code, wav, order, read, pdf } = require('./fixtures.cjs')
const { resolveFolder } = require('../dist/domain/catalog')
const { GoogleDrive } = require('../dist/adapters/google-drive')
const { BeatStars } = require('../dist/adapters/beatstars')
const { gmail } = require('../dist/adapters/gmail')
const { pruneCache } = require('../dist/application/cache')
const auth = { accessToken: async () => 'synthetic' }
test('Drive discovery escapes literals, paginates, never writes and propagates failures', async () => {
  const calls = []
  const drive = new GoogleDrive(auth,async (url,init) => {
    calls.push(url)
    assert(!init.method && !url.includes('permissions'))
    const params = new URL(url).searchParams
    if (params.has('pageToken')) return Response.json({ files:[{ id:'one' }] })
    assert(params.get('q').includes("name = 'O\\'Neil\\\\x'"))
    return Response.json({ files:[], nextPageToken:'2' })
  })
  assert.equal((await drive.findFolder("O'Neil\\x")).id,'one')
  assert.equal((await drive.findFileByName('dir',"O'Neil\\x")).id,'one')
  assert.equal(calls.length,4)
  for (const status of [401,403,500]) {
    const broken = new GoogleDrive(auth,async () => new Response('raw',{ status }))
    await assert.rejects(broken.findFileByName('dir','x'),code(status === 500 ? 'AUTH_TEMPORARILY_UNAVAILABLE' : 'AUTH_REQUIRED'))
  }
  const dup = new GoogleDrive(auth,async () => Response.json({ files:[{},{}] }))
  await assert.rejects(dup.findFolder('x'),code('ASSET_AMBIGUOUS'))
})
test('Drive creates folders once and persists a private catalog', async t => {
  const f = fixture(t), created = []
  const drive = new GoogleDrive(auth,async (url,init) => {
    if (!init.method) return Response.json({ files:[] })
    created.push(JSON.parse(init.body))
    return Response.json({ id:'folder'+created.length })
  })
  for (let i=0;i<2;i++) assert.equal(await resolveFolder(f.p.catalogPath,order.beatName,name => drive.ensureBeatFolder(name)),'folder2')
  assert.deepEqual(created.map(c => [c.name,c.parents]),[['Beat Deliveries',['root']],[order.beatName,['folder1']]])
  assert.equal(read(f.p.catalogPath).beats[0].folderId,'folder2')
  assert.equal(fs.statSync(f.p.catalogPath).mode & 0o777,0o600)
})
test('Drive resumable PUT consumes a disk stream and rejects session URL substitution', async t => {
  const f = fixture(t)
  const upload = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test'
  const drive = new GoogleDrive(auth,async (url,init) => {
    assert.equal(init.redirect,'error')
    if (init.method === 'POST') {
      assert(url.includes('uploadType=resumable'))
      assert.equal(init.headers.get('x-upload-content-length'),String(wav.length))
      return new Response(null,{ headers:{ Location:upload } })
    }
    assert.equal(url,upload)
    assert.equal(init.method,'PUT')
    assert(init.body instanceof fs.ReadStream)
    const bytes = []
    for await (const value of init.body) bytes.push(value)
    assert.deepEqual(Buffer.concat(bytes),wav)
    return Response.json({ id:'wav' })
  })
  assert.equal((await drive.uploadFile('dir','file',f.sources.wav,'audio/wav')).id,'wav')
  const bad = new GoogleDrive(auth, async () => new Response(null,{ headers:{ Location:'https://evil.invalid' } }))
  await assert.rejects(bad.uploadFile('dir','file',f.sources.wav,'audio/wav'),code('ASSET_INVALID'))
})
test('public read is explicit and permission creation fails closed', async () => {
  const reader = { type:'anyone',role:'reader' }
  for (const state of ['exists','create','denied']) {
    let posts = 0
    const drive = new GoogleDrive(auth,async (url,init) => {
      assert(url.includes('/files/song/permissions'))
      if (!init.method) return Response.json({ permissions:state === 'exists' ? [reader] : [] })
      posts++
      assert.deepEqual(JSON.parse(init.body),{ ...reader,allowFileDiscovery:false })
      return Response.json(reader,{ status:state === 'denied' ? 403 : 200 })
    })
    if (state === 'denied') await assert.rejects(drive.publishPublicRead('song'),code('DRIVE_PERMISSION_FAILED'))
    else await drive.publishPublicRead('song')
    assert.equal(posts,state === 'exists' ? 0 : 1)
  }
})
const tokens = { getAccessToken:async () => 'a' }
const tracks = (content,totalElements) => Response.json({ data:{ member:{ inventory:{ tracks:{ content,totalElements } } } } })
test('Studio exact match across pages, WAV-only query, signed stream and age-based cache pruning', async t => {
  const f = fixture(t)
  let downloads = 0
  const stars = new BeatStars(f.p,tokens,async (url,init) => {
    if (url.includes('amazonaws.com')) {
      assert.equal(init.redirect,'error')
      assert(!init.headers)
      downloads++
      return new Response(wav)
    }
    const { query,variables } = JSON.parse(init.body)
    if (query.includes('getUploadedTracks'))
      return tracks([variables.page ? { title:'SONG',id:'123' } : { title:'Song 2',id:'11' }],2)
    assert(!query.includes('stemsFile'))
    return Response.json({ data:{ track:{ bundle:{ mainAudioFile:{ signedUrl:'https://bucket.s3.amazonaws.com/test?Signature=x' } } } } })
  })
  await assert.rejects(stars.getTrackDownloadUrl('"){}'),code('INVALID_INPUT'))
  const { wav:file } = await stars.acquire('song',['wav'])
  assert.equal(downloads,1)
  assert.equal(path.basename(file),crypto.createHash('sha256').update(wav).digest('hex')+'.wav')
  assert.equal(fs.statSync(file).mode & 0o777,0o600)
  const other = path.join(path.dirname(file),'other.wav')
  fs.writeFileSync(other,wav)
  fs.utimesSync(file,0,0)
  const opts = { cacheDir:f.p.cacheDir,maxAgeDays:1 }
  assert.equal(pruneCache({ ...opts,dryRun:true }).files,1)
  assert(fs.existsSync(file))
  assert.equal(pruneCache(opts).bytes,wav.length)
  assert(!fs.existsSync(file) && fs.existsSync(other))
})
test('Studio missing, ambiguous and invalid binary failures do not populate cache', async t => {
  const f = fixture(t)
  for (const count of [0,2]) {
    const stars = new BeatStars(f.p,tokens,async () => tracks(Array(count).fill({ title:'Song',id:'1' }),count))
    await assert.rejects(stars.findTrack('song'),code(count ? 'ASSET_AMBIGUOUS' : 'ASSET_MISSING'))
  }
  const stars = new BeatStars(f.p,tokens,async (url,init) => {
    if (!init.body) return new Response('<html>')
    if (init.body.includes('getUploadedTracks')) return tracks([{ title:'Song',id:'1' }],1)
    return Response.json({ data:{ track:{ bundle:{ mainAudioFile:{ signedUrl:'https://s3.amazonaws.com/test?Signature=x' } } } } })
  })
  await assert.rejects(stars.acquire('song',['wav']),code('ASSET_INVALID'))
  assert.deepEqual(fs.readdirSync(path.join(f.p.cacheDir,'downloads')),[])
})
test('Gmail single envelope, text and HTML, PDF, acceptance verification', async () => {
  const from = 'sender@example.invalid', to = order.customerEmail
  const sent = []
  const mail = gmail(k => k === 'GMAIL_USER' ? from : 'dummy',() => ({ async sendMail(msg) {
    sent.push(msg)
    return { messageId:msg.messageId,accepted:[{ address:to }],rejected:[],response:sent.length === 1 ? '250 accepted' : '500' }
  } }))
  const data = { to,messageId:'<id@test.invalid>',subject:'Hello',html:'<p>Hi</p>',text:'Hi',invoiceNumber:'WV123',pdf }
  await assert.rejects(mail.sendEmail({ ...data,to:to+','+from }),code('INVALID_INPUT'))
  assert.deepEqual((await mail.sendEmail(data)).accepted,[to])
  assert.deepEqual(sent[0].envelope,{ from,to:[to] })
  assert.deepEqual(sent[0].attachments,[{ content:pdf,contentType:'application/pdf',filename:'License_WV123.pdf' }])
  assert.equal(sent[0].html,data.html)
  assert.equal(sent[0].text,data.text)
  await assert.rejects(mail.sendEmail(data),code('SMTP_FAILED'))
})

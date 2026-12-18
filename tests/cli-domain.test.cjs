const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { producer, fixture, order, code, wav, zip, pdf, read } = require('./fixtures.cjs')
const { parseArgs } = require('../dist/cli/parser')
const { formatOutput } = require('../dist/cli/output')
const { LICENSE_TIERS, parseLicenseType } = require('../dist/config/licenses')
const { renderEmail } = require('../dist/templates/email-renderer')
const v = require('../dist/domain/validation')
const invoice = require('../dist/domain/invoice')

const identity = ['--beat',order.beatName,'--type','WAV','--email',order.customerEmail,'--order-id',order.sourceOrderId]
const args = ['delivery','plan',...identity,'--price','50000','--name',order.customerName]
test('parser enforces flag shapes and a single message value', () => {
  const parsed = parseArgs([...args,'--message','hello there','--json'])
  assert.equal(parsed.flags.message,'hello there')
  assert(parsed.switches.has('json'))
  for (const more of [['--message'],['--message','--json'],['--message','x','y'],['--json','--json'],['--name','x'],
    ['--force'],['--wav','bad'],['--json','false'],['-x'],['--email=a']]) {
    assert.throws(() => parseArgs([...args,...more]),code('INVALID_INPUT'))
  }
  for (const bad of [['auth','beatstars-login','--mfa','123456'],['catalog','list','--source','bad'],['delivery','approve','--draft','d'],['doctor','--live','--live'],
    ['cache','prune','--max-age-days','1e3'],['delivery','preflight',...identity,'--name','x']])
    assert.throws(() => parseArgs(bad),code('INVALID_INPUT'))
})
test('CLI launches from a different directory with synthetic settings and a fake security command', t => {
  const f = fixture(t)
  const bin = path.resolve(__dirname,'../bin/beat-send')
  const mock = path.join(f.root,'security.cjs')
  fs.writeFileSync(mock,`
    const child = require('node:child_process')
    const run = child.execFileSync
    child.execFileSync = (cmd,args,options) => {
      if (cmd !== '/usr/bin/security') return run(cmd,args,options)
      if (args.includes('-w')) require('node:fs').writeFileSync('access','forbidden')
      throw Error('mock Keychain')
    }
  `)
  fs.writeFileSync(f.p.envPath,'GMAIL_USER=synthetic\nGMAIL_APP_PASSWORD=hidden', { mode:0o600 })
  const env = { ...f.env, NODE_OPTIONS:'--require ' + JSON.stringify(mock), PATH: f.root + ':' + path.dirname(process.execPath) + ':/bin:/usr/bin', HOME: f.root, TMPDIR: f.root }
  const run = (...argv) => spawnSync(bin,argv,{ cwd: f.root, env, encoding:'utf8' })
  fs.writeFileSync(f.p.beatstarsClientPath,'invalid-hidden',{ mode:0o600 })
  const before = f.snapshot()
  assert.match(run('--help').stdout,/delivery prepare/)
  for (const cmd of [['doctor'],['auth','status']]) {
    const result = run(...cmd,'--json')
    assert.equal(result.status,0,result.stderr)
    const info = JSON.parse(result.stdout)
    assert.equal(info.koreanFont,true)
    assert.equal(info.gmail.envFilePresent,true)
    assert.equal(info.gmail.user,false)
    assert.equal(info.stores.history,true)
    assert.equal(info.beatstars.structuredTokens,false)
    assert.equal(info.beatstars.clientFilePresent,true)
    assert(!result.stdout.includes('hidden'))
  }
  env.BEATSEND_FONT_PATH = path.join(f.root,'missing.ttf')
  assert.equal(JSON.parse(run('doctor','--json').stdout).koreanFont,false)
  assert(!fs.existsSync(path.join(f.root,'access')))
  assert.equal(JSON.parse(run(...args,'--json').stdout).catalogMatch,true)
  const bad = run(...args,'--message','--json')
  assert.equal(bad.status,2)
  assert.equal(JSON.parse(bad.stdout).code,'INVALID_INPUT')
  assert.deepEqual(f.snapshot(),before)
})
test('redacts secrets, bearer values and signed URLs in JSON', () => {
  const out = formatOutput({ accessToken:'fake1', b:'Bearer fake2', c:'password=fake3', d:'https://host/x?sig=fake4' }, true)
  assert(!out.includes('fake'))
  JSON.parse(out)
})
test('one mailbox only, including rejection of lists, header injection and malformed domains', () => {
  assert.equal(v.validateEmail('a.b+2@abc.co.kr'),'a.b+2@abc.co.kr')
  for (const value of ['a@b.io,c@d.io','a@b.io;c@d.io','"a"@b.io',"'a'@b.io",'a@b.io (x)','a@b.io\r\nbcc:c@d.io',
    'A <a@b.io>', 'a@b.io c@d.io','x@@a.io','a@b', 'a@a..io','a@-a.io','a@a-.io','a..b@a.io','a@127.0.0.1','a@.io'])
    assert.throws(() => v.validateEmail(value),code('INVALID_INPUT'))
})
test('domain rejects unsafe names, prices, IDs and unsupported tiers', () => {
  for (const fields of [{ price:-1 },{ price:NaN },{ price:Infinity },{ price:1.5 },{ price:'3' },{ customerName:' ' },
    { beatName:'../song' },{ beatName:'x\nc' },{ sourceOrderId:'\0' },{ sourceOrderId:'a'.repeat(351) },{ customMessage:'a\rb' }])
    assert.throws(() => v.validateOrder({ ...order,...fields },'KRW'),code('INVALID_INPUT'))
  for (const tier of ['wav','OTHER','__proto__','constructor',undefined]) assert.throws(() => parseLicenseType(tier),code('INVALID_INPUT'))
  assert.equal(v.validateOrder({ ...order,price:0 },'KRW').price,0)
})
test('links use an exact HTTPS origin and binary signatures are strict', () => {
  for (const link of ['http://drive.google.com/a','https://drive.google.com.evil.test/a','https://localhost/a','https://10.0.0.1/a',
    'https://evil@drive.google.com/a','https://drive.google.com:88/a','javascript:alert(1)','https://drive.google.com/x"y'])
    assert.throws(() => v.validateDriveLink(link))
  for (const host of ['127.0.0.1','localhost','169.254.169.254','s3.amazonaws.com.invalid','evil.amazonaws.com','[::1]'])
    assert.throws(() => v.validateSignedUrl(`https://${host}/x?Signature=x`))
  assert.throws(() => v.validateSignedUrl('https://s3.amazonaws.com/song'))
  v.validateSignedUrl('https://bucket.s3.us-east-1.amazonaws.com/song?X-Amz-Signature=x')
  for (const tag of ['RIFF','RF64','BW64']) {
    const b = Buffer.from(wav); b.write(tag); v.validateHeader('wav',b)
  }
  v.validateHeader('stems',zip); v.validateHeader('pdf',pdf)
  for (const [kind,b] of [['wav',Buffer.alloc(64)],['wav',wav.subarray(0,12)],['stems',Buffer.from('PK00')],['pdf',zip]])
    assert.throws(() => v.validateHeader(kind,b),code('ASSET_INVALID'))
})
test('invoice legacy prefixes, two-digit minimum, dates, KRW and private atomic counter', t => {
  const f = fixture(t), date = new Date(2026,5,1)
  assert.equal(invoice.formatLicenseDate(date),'Mon, 1 Jun 2026')
  assert.equal(invoice.formatPrice(50000,'KRW'),'₩50,000')
  assert.equal(invoice.formatInvoiceNumber('TRACKOUT',105,date),'TR060126105')
  assert.equal(invoice.reserveNextInvoiceNumber(f.p.dataDir,'WAV',date),'WV06012605')
  assert.deepEqual(read(f.file('counter')).counters,{ WV:5,TR:0,UL:0 })
  assert.equal(fs.statSync(f.file('counter')).mode & 0o777,0o600)
})
for (const [licenseType,label] of [['WAV',undefined],['TRACKOUT','STEMS'],['UNLIMITED','TRACKSTEMS']]) {
  test(`${licenseType} email parity, entitlement, escaping and exact subject/title`, () => {
    const input = { ...order,licenseType,customerName:"<img src=x> O'Neil",beatName:'A & "B"',
      customMessage:'<script>x</script>\n둘',invoiceNumber:'<svg>',wavLink:'https://drive.google.com/file/a?x=1&y=2',
      stemsLink:'https://drive.google.com/file/secret-stems' }
    const { subject,html,text,templateVersion } = renderEmail(input,producer)
    assert.equal(subject,'A & "B" (Prod. Studio Iris) | 비트')
    assert(text.includes(licenseType === 'UNLIMITED' ? 'Studio Iris: UNLIMITED LEASE' :
      `Studio Iris – "${input.beatName}" ${licenseType} LICENSE CONTRACT | ${input.customerName}`))
    assert(templateVersion)
    assert.doesNotMatch(html,/<script>|<img|<svg>|MP3|10년|5,000|50,000|Beat Delivery|라이선스/)
    assert.match(html,/&lt;script&gt;x&lt;\/script&gt;<br>둘/)
    for (const str of ['&lt;svg&gt;','O&#39;Neil','&quot;B&quot;','x=1&amp;y=2','#0f1117']) assert(html.includes(str))
    for (const str of ['WAV 파일 다운로드','첨부된 라이센스 계약서(PDF)를 확인해주세요.','Instagram: @studioiris',
      'https://instagram.com/studioiris', ...producer.terms[licenseType]])
      assert(html.includes(str) && text.includes(str),str)
    for (const part of [html,text]) {
      assert.doesNotMatch(part,/크레딧에|Produced by Studio Iris/)
      assert.doesNotMatch(part,/상충|사용 전 확인|10년|5,000|50,000|MP3|라이선스/)
      for (const [tier,lines] of Object.entries(producer.terms))
        assert.equal(part.includes(lines[0]),tier === licenseType)
      if (label) assert(part.includes(label + ' 파일 다운로드'))
      else assert(!part.includes('secret-stems') && !part.includes('STEMS'))
    }
    assert.throws(() => renderEmail({ ...input,wavLink:undefined },producer),code('ASSET_MISSING'))
    assert.throws(() => renderEmail({ ...input,wavLink:'javascript:alert(1)' },producer))
    if (label) assert.throws(() => renderEmail({ ...input,stemsLink:'' },producer),code('ASSET_MISSING'))
  })
}

test('CLI private prepare, confirmation gate, status and dry run stay offline with a mocked PDF adapter', t => {
  const f = fixture(t)
  const mock = path.join(f.root,'mocks.cjs')
  fs.writeFileSync(mock,[
    "global.fetch = () => { throw Error('network disabled') }",
    "require('node:child_process').execFileSync = () => { throw Error('Keychain disabled') }",
    "require(" + JSON.stringify(require.resolve('../dist/adapters/license-pdf')) + ").renderLicense = async () => Buffer.from('%PDF-1.7 synthetic')",
  ].join('\n'))
  const bin = require.resolve('../dist/cli/main')
  const run = (expected,...argv) => {
    const result = spawnSync(process.execPath,['-r',mock,bin,'delivery',...argv,'--json'],
      { cwd:f.root,env:{ ...f.env, HOME:f.root, TMPDIR:f.root }, encoding:'utf8' })
    assert.equal(result.status,expected,result.stdout + result.stderr)
    return JSON.parse(result.stdout)
  }
  const d = run(0,'prepare',...args.slice(2),'--wav',f.sources.wav,'--message',"한글 'world'")
  const ref = ['--draft',d.draftId]
  const approve = ['approve',...ref,'--digest',d.approvalDigest]
  assert.equal(run(1,...approve).code,'APPROVAL_REQUIRED')
  assert.equal(run(1,'send',...ref,'--dry-run').code,'APPROVAL_REQUIRED')
  assert(run(0,...approve,'--confirm').approved)
  assert(run(0,'status',...ref).approved)
  const before = f.snapshot()
  assert.equal(run(0,'send',...ref,'--dry-run').emailSubmitted,false)
  assert.deepEqual(f.snapshot(),before)
})

test('Drive CLI keeps explicit and existing review modes separate and confirm only skips stdin', t => {
  const f = fixture(t)
  const prefix = ['auth','drive-reconnect']
  const account = 'owner@example.invalid', clientId = '123-test.apps.googleusercontent.com'
  const explicit = ['--account',account,'--client-id',clientId,'--app-name','Example']
  for (const bad of [['plan'],['reconnect',...explicit.slice(0,4)],['plan','--use-existing','--confirm'],
    ['reconnect',...explicit,'--confirm'],['plan','--use-existing','--account',account],
    ['reconnect','--use-existing','--client-id',clientId]])
    assert.throws(() => parseArgs([...prefix,...bad]),code('INVALID_INPUT'))
  const mock = path.join(f.root,'mock.cjs')
  fs.writeFileSync(mock,`
    const drive = require(${JSON.stringify(require.resolve('../dist/auth/drive-oauth'))})
    const reconnect = drive.driveReconnect
    drive.driveReconnect = (mode,input,p,deps) => reconnect(mode,input,p,{
      ...deps, request:async () => { throw Error('offline') },
      consent:async url => {
        const params = new URL(url).searchParams
        const callback = new URL(params.get('redirect_uri'))
        callback.searchParams.set('state',params.get('state'))
        callback.searchParams.set('error','access_denied')
        return callback
      },
    })
  `)
  const run = (...args) => spawnSync(process.execPath,['-r',mock,require.resolve('../dist/cli/main'),...prefix,...args,'--json'],
    { cwd:f.root,env:f.env,encoding:'utf8' })
  assert.equal(JSON.parse(run('plan',...explicit).stdout).appName,'Example')
  fs.writeFileSync(f.p.envPath,`GOOGLE_DRIVE_USER=${account}\nGOOGLE_OAUTH_CLIENT_ID=${clientId}\nGOOGLE_OAUTH_CLIENT_SECRET=hidden`, { mode:0o600 })
  const plan = JSON.parse(run('plan','--use-existing','--app-name','Custom').stdout)
  assert.equal(plan.appName,'Custom')
  assert.equal(plan.account,account)
  assert.equal(plan.clientId,clientId)
  for (const flags of [explicit,['--use-existing']])
    assert.equal(JSON.parse(run('reconnect',...flags).stdout).code,'APPROVAL_REQUIRED')
  const result = run('reconnect','--use-existing','--confirm')
  assert.equal(JSON.parse(result.stdout).code,'AUTH_REQUIRED')
  assert.match(result.stdout,/denied Google callback/)
  for (const field of [account,clientId,'BeatSend',plan.scope,f.p.credentialPath])
    assert(result.stderr.includes(field))
  assert(!(result.stdout+result.stderr).includes('hidden'))
  assert(!fs.existsSync(f.p.credentialPath))
})

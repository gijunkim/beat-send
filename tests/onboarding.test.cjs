const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { paths } = require('../dist/config/paths')
const { currencies, validateProducer } = require('../dist/config/producer')
const { initialize } = require('../dist/application/init')
const { demoPdf } = require('../dist/application/demo-assets')
const { formatPrice } = require('../dist/domain/invoice')
const { producer, wav, code, read } = require('./fixtures.cjs')
const { Keychain } = require('../dist/auth/keychain')

function studio(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'beatsend-studio-'))
  t.after(() => fs.rmSync(tmp,{ recursive:true, force:true }))
  const env = { BEATSEND_HOME:path.join(tmp,'New Producer'), HOME:tmp, TMPDIR:tmp }
  const p = paths(env)
  const mock = path.join(tmp,'no-service.cjs')
  fs.writeFileSync(mock,`
    const stop = () => process.exit(90)
    global.fetch = stop
    const cp = require('node:child_process')
    cp.execFile = cp.execFileSync = cp.spawnSync = stop
  `)
  const run = (...args) => {
    const r = spawnSync(process.execPath,['-r',mock,require.resolve('../dist/cli/main'),...args,'--json'],
      {cwd:tmp,env,encoding:'utf8'})
    assert.equal(r.status,0,r.stdout + r.stderr)
    return JSON.parse(r.stdout)
  }
  return { tmp, p, env, run }
}

test('a new producer can prepare, review, approve and dry run using only local files', t => {
  const {tmp,p,run} = studio(t)
  const setup = run('init','--name','Arc & Co')
  assert.equal(setup.currency,'USD')
  assert.equal(setup.language,'en')
  assert.equal(setup.profilePath,p.profilePath)
  assert.equal(setup.settingsPath,p.envPath)
  assert.deepEqual(read(p.profilePath).terms,{})
  assert.equal(p.cacheDir,path.join(p.home,'cache'))
  for (const dir of [p.home,p.dataDir,p.templatesDir,path.dirname(p.envPath)])
    assert.equal(fs.statSync(dir).mode & 0o777,0o700)
  for (const file of [p.envPath,...fs.readdirSync(p.dataDir).map(name => path.join(p.dataDir,name))])
    assert.equal(fs.statSync(file).mode & 0o777,0o600)
  const original = fs.readFileSync(p.profilePath)
  assert.throws(() => initialize(p,{name:'Replacement'}),code('RECONCILIATION_REQUIRED'))
  assert.deepEqual(fs.readFileSync(p.profilePath),original)
  fs.writeFileSync(path.join(tmp,'song.wav'),wav)
  fs.writeFileSync(path.join(tmp,'License.pdf'),demoPdf())
  const d = run('delivery','prepare','--name','A <Buyer>','--email','buyer@example.invalid',
    '--beat','Luna','--price','49.95','--order-id','purchase-123','--type','WAV',
    '--license-pdf','License.pdf','--wav','song.wav')
  const page = fs.readFileSync(d.previewHtmlPath,'utf8')
  assert(page.includes('$49.95') && page.includes('A &lt;Buyer&gt;'))
  const email = fs.readFileSync(path.join(path.dirname(d.previewHtmlPath),'email.html'),'utf8')
  assert.match(email, /lang="en"/)
  assert.match(email,/Arc &amp; Co/)
  assert.doesNotMatch(email,/Instagram|<li |<Buyer>|BeatSend|beat-send/)
  assert.equal(d.emailSubmitted,false)
  const id = ['--draft',d.draftId]
  assert.equal(run('delivery','approve',...id,'--digest',d.approvalDigest,'--confirm').approved,true)
  const dry = run('delivery','send',...id,'--dry-run')
  assert.equal(dry.emailSubmitted,false)
  assert.equal(dry.approved,true)
  assert.equal(dry.currency,'USD')
  assert.equal(dry.subject,'Luna (Prod. Arc & Co) | Beat files')
  assert.deepEqual(read(path.join(p.dataDir,'invoice-counter.json')).counters,{WV:0,TR:0,UL:0})
  assert.deepEqual(read(path.join(p.dataDir,'delivery-receipts.json')).receipts,[])
})
test('setup isolates Keychain services and never fills missing files in an existing home', t => {
  const {p,tmp} = studio(t)
  fs.mkdirSync(p.home)
  assert.throws(() => initialize(p,{name:'Iris'}),code('RECONCILIATION_REQUIRED'))
  assert.deepEqual(fs.readdirSync(p.home),[])
  const [a,b] = ['Alpha','Beta'].map(name => {
    const loc = paths({BEATSEND_HOME:path.join(tmp,name)})
    initialize(loc,{ name, language:'ko', currency:'KRW', instagram:'@iris' })
    return read(loc.profilePath)
  })
  assert.equal(a.instagram,'iris')
  assert.notEqual(a.keychainService,b.keychainService)
  assert.equal(a.currency,'KRW')
  assert.equal(b.language,'ko')
  for (const key of ['svc -a user','-i','xx\nexit','a;exit','']) {
    assert.throws(() => new Keychain(() => assert.fail(),key),code('INVALID_INPUT'))
    assert.throws(() => validateProducer({...producer,keychainService:key}),code('INVALID_INPUT'))
  }
  for (const bad of [{language:'fr'},{name:'../artist'},{instagram:'bad/value'},
    {terms:{OTHER:[]}},{terms:{WAV:['bad\nline']}},{currency:'TEST'}])
    assert.throws(() => validateProducer({...producer,...bad}), code('INVALID_INPUT'))
})
test('first setup rejects unsafe names and mixed path overrides before writing', t => {
  const {p,tmp,env} = studio(t)
  assert.throws(() => initialize(p,{name:'Bad\nName'}),code('INVALID_INPUT'))
  assert.throws(() => initialize(paths({...env, BEATSEND_DATA_DIR:path.join(tmp,'other')}),
    {name:'Iris'}),code('INVALID_INPUT'))
  assert(!fs.existsSync(p.home))
})
test('prices retain precision for supported currencies and reject fractions for KRW and JPY', () => {
  assert.equal(formatPrice(19.99,'USD'),'$19.99')
  for (const currency of currencies) {
    assert.throws(() => formatPrice(0.005,currency),code('INVALID_INPUT'))
    if (['KRW','JPY'].includes(currency)) assert.throws(() => formatPrice(0.01,currency),code('INVALID_INPUT'))
    else assert(formatPrice(0.01,currency).endsWith('0.01'))
  }
})
test('demo ignores private overrides, requires no providers and emits only static review files', t => {
  const {p,run,env} = studio(t)
  env.BEATSEND_DATA_DIR = p.dataDir
  env.BEATSEND_ENV_PATH = p.envPath
  env.BEATSEND_TEMPLATES_DIR = p.templatesDir
  const {previewHtmlPath,emailSubmitted} = run('demo')
  assert(!fs.existsSync(p.home))
  assert.equal(emailSubmitted,false)
  const dir = path.dirname(previewHtmlPath)
  assert.deepEqual(fs.readdirSync(dir).sort(),['beat.wav','email.html','license-preview.pdf','preview.html'])
  const html = fs.readFileSync(previewHtmlPath,'utf8')
  assert.doesNotMatch(html,/delivery approve|delivery send|draft\.json|https?:\/\//)
  assert.match(html,/Offline demo/)
  assert.match(html,/Night Drive/)
  assert.equal(html.match(/<i style=/g).length,144)
  const script = html.match(/<script>(.*?)<\/script>/s)[1]
  assert(html.includes("script-src 'sha256-" + createHash('sha256').update(script).digest('base64') + "'"))
  assert.equal(fs.readFileSync(path.join(dir,'beat.wav')).length, 44 + 44100 * 2 * 10)
  assert.deepEqual(fs.readFileSync(path.join(dir,'license-preview.pdf')),demoPdf())
})

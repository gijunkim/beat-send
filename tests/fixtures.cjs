const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { paths, files } = require('../dist/config/paths')
const { LICENSE_TIERS } = require('../dist/config/licenses')
const producer = { name:'Studio Iris', language:'ko', instagram:'studioiris', currency:'KRW',
  keychainService:'beat-send', driveAppName:'BeatSend',
  terms:{ WAV:['테스트 문구 WAV'], TRACKOUT:['테스트 문구 TRACKOUT'], UNLIMITED:['테스트 문구 UNLIMITED'] } }
const order = { sourceOrderId: 'test:order:1', customerEmail: 'buyer@example.invalid', customerName: "홍 O'Neil",
  beatName: '빛 "Luna"', price: 50000, licenseType: 'WAV', customMessage: '안녕\nHello' }
const receipt = (attempt, email = order.customerEmail) => ({
  messageId: attempt.messageId, response: '250 OK synthetic', accepted: [email], rejected: [],
})
const wav = Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(48)])
const zip = Buffer.from('PK\x03\x04synthetic')
const pdf = Buffer.from('%PDF-1.7 synthetic')
const code = expected => error => error.code === expected
const read = file => JSON.parse(fs.readFileSync(file))
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 })
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beatsend-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = { BEATSEND_DATA_DIR: path.join(root, 'state'), BEATSEND_TEMPLATES_DIR: path.join(root,'templates'),
    BEATSEND_CACHE_DIR: path.join(root,'cache'), BEATSEND_ENV_PATH: path.join(root,'settings') }
  const p = paths(env)
  const file = key => path.join(p.dataDir, files[key])
  fs.mkdirSync(p.dataDir)
  fs.mkdirSync(p.templatesDir)
  for (const t of Object.values(LICENSE_TIERS)) fs.writeFileSync(path.join(p.templatesDir, t.docxTemplate), 'synthetic')
  write(p.profilePath,producer)
  write(file('ledger'), { schemaVersion: 1, receipts: [], reconciliations: [{ note: 'keep' }] })
  write(file('history'), { deliveries: [] })
  write(file('counter'), { counters: { WV: 4, TR: 0, UL: 0 } })
  write(file('catalog'), { beats: [{ name: order.beatName, id: 'first' }] })
  const sources = { wav: path.join(root, 'song.wav'), stems: path.join(root, 'song.zip') }
  fs.writeFileSync(sources.wav, wav)
  fs.writeFileSync(sources.stems, zip)
  const snapshot = () => fs.readdirSync(p.dataDir, { recursive: true }).sort()
    .map(s => path.join(p.dataDir,s)).filter(f => fs.statSync(f).isFile()).map(f => [f,fs.readFileSync(f)])
  return { root, p, file, env, sources, snapshot, options: { dataDirectory: p.dataDir },
    ledger: () => read(file('ledger')), history: () => read(file('history')) }
}
module.exports = { producer, order, fixture, receipt, wav, zip, pdf, code, read, write }

import path from 'node:path'
import os from 'node:os'

export const root = path.resolve(__dirname, '../..')
export const draftFiles = {
  draft: 'draft.json', html: 'email.html', text: 'email.txt', pdf: 'license-preview.pdf',
  preview: 'preview.html', approval: 'approval.json', sent: 'sent.json',
} as const
export const files = {
  ledger: 'delivery-receipts.json', history: 'delivery-history.json', lock: 'delivery-send.lock',
  counter: 'invoice-counter.json', catalog: 'catalog.json', drive: 'drive-oauth.json',
  renderer: path.join(root, 'renderer/render_license.py'), python: '/usr/bin/python3',
  office: '/Applications/LibreOffice.app/Contents/MacOS/soffice',
} as const

export function paths(env = process.env) {
  const resolve = (value: string | undefined, fallback: string) => path.resolve(root, value || fallback)
  const home = resolve(env.BEATSEND_HOME, path.join(os.homedir(), 'Library/Application Support/BeatSend'))
  const dataDir = resolve(env.BEATSEND_DATA_DIR, path.join(home, 'records'))
  // A legacy custom data directory must never fall back to the operator's credentials.
  const credentials = env.BEATSEND_DATA_DIR ? dataDir : path.join(home, 'credentials')
  return {
    home, profilePath:path.join(dataDir,'producer.json'),
    dataDir, cacheDir: resolve(env.BEATSEND_CACHE_DIR, env.BEATSEND_HOME ? path.join(home,'cache') : path.join(os.homedir(), 'Library/Caches/BeatSend')),
    envPath: resolve(env.BEATSEND_ENV_PATH, path.join(credentials, '.env.local')),
    fontPath: resolve(env.BEATSEND_FONT_PATH, 'templates/fonts/NotoSansKR.ttf'),
    templatesDir: resolve(env.BEATSEND_TEMPLATES_DIR, path.join(home, 'licenses')),
    beatstarsClientPath: path.join(credentials, 'beatstars-client.json'),
    catalogPath: path.join(dataDir, files.catalog), credentialPath: path.join(credentials, files.drive),
  }
}
export type Paths = ReturnType<typeof paths>

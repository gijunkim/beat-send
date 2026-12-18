import { readProducer } from '../config/producer'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { files, type Paths } from '../config/paths'
import { LICENSE_TIERS } from '../config/licenses'
import { readCounter } from '../domain/invoice'
import { readCatalog } from '../domain/catalog'
import { readHistory, readLedger, inspectLock } from '../domain/delivery-guard'
import { producerKeychain, type Keychain } from './keychain'
import { driveAccount, driveOAuth, inspectDrive } from './drive-oauth'
import { settings, environment } from './environment'
import { BeatStarsAuth } from './beatstars'
import { gmail } from '../adapters/gmail'
import { BeatSendError } from '../domain/errors'

function check(fn: () => unknown) {
  try { fn(); return true } catch { return false }
}
function executable(file: string) {
  return check(() => fs.accessSync(file, fs.constants.X_OK))
}
export async function health(p: Paths, live = false, keychain?: Keychain) {
  const liveErrors: Record<string, string> = {}
  async function probe(service: string, fn: () => Promise<unknown>) {
    try { await fn(); return true }
    catch (error) {
      liveErrors[service] = error instanceof BeatSendError ? error.code : 'UNKNOWN'
      return false
    }
  }
  const templates = Object.fromEntries(Object.entries(LICENSE_TIERS).map(([name,t]) =>
    [name, check(() => fs.accessSync(path.join(p.templatesDir, t.docxTemplate), fs.constants.R_OK))]))
  const stores = {
    receipts: check(() => readLedger(p.dataDir)), history: check(() => readHistory(p.dataDir)),
    counters: check(() => readCounter(p.dataDir)), catalog: check(() => readCatalog(p.catalogPath)),
    lockClear: check(() => inspectLock(p.dataDir)),
  }
  const koreanFont = check(() => {
    fs.accessSync(p.fontPath, fs.constants.R_OK)
    if (!fs.statSync(p.fontPath).isFile()) throw new Error()
  })
  const python = executable(files.python)
  const pythonDocx = python && check(() => execFileSync(files.python, ['-B','-c','import docx'],
    { stdio: 'ignore', timeout: 10000, shell: false }))
  const soffice = [files.office, ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
    .map(dir => path.join(dir, 'soffice'))].some(executable)
  const initialized = check(() => readProducer(p))
  if (initialized) keychain ??= producerKeychain(p)
  const beatstars = { ...keychain?.presence(), clientFilePresent: fs.existsSync(p.beatstarsClientPath) }
  let drive
  try { drive = inspectDrive(p.credentialPath) } catch { drive = { hasRefreshToken: false, invalid: true } }
  const keys = Object.keys(process.env)
  const gmailPresence = { user: keys.includes(settings.gmailUser), appPassword: keys.includes(settings.gmailPassword),
    envFilePresent: fs.existsSync(p.envPath) }
  const liveChecks = live && initialized ? {
    drive: await probe('drive', async () => {
      const email = await driveAccount(await driveOAuth(p).accessToken())
      const expected = environment(p)(settings.driveUser)
      if (expected && email.toLowerCase() !== expected.toLowerCase()) throw new Error()
    }),
    gmail: await probe('gmail', () => gmail(environment(p)).verify()),
    beatstars: await probe('beatstars', () => new BeatStarsAuth(p, keychain).getAccessToken({ forceRefresh: true })),
  } : undefined
  return { initialized, beatstars, drive, gmail: gmailPresence, python, pythonDocx, soffice, koreanFont, templates, stores, liveChecks,
    liveErrors: Object.keys(liveErrors).length ? liveErrors : undefined }
}

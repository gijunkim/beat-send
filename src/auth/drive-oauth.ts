import { readProducer } from '../config/producer'
import fs from 'node:fs'
import { readPrivateFile } from './private-file'
import path from 'node:path'
import { createServer } from 'node:http'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { OAuth2Client, type Credentials } from 'google-auth-library'
import { type Paths } from '../config/paths'
import { fail, invalid, BeatSendError } from '../domain/errors'
import { validateEmail } from '../domain/validation'
import { atomicJSON, writePrivate } from '../domain/storage'
import { settings, environment, refreshWindow } from './environment'

export const driveScope = 'https://www.googleapis.com/auth/drive.file'
export const driveBase = 'https://www.googleapis.com/drive/v3'
const callback = 'http://localhost:18080/oauth/callback'
interface Saved extends Credentials {
  client_id?: string
  client_secret?: string
  account_email?: string
  refresh_token_expires_in?: number
  expires_in?: number
}
const oauthErrors = ['invalid_grant','deleted_client','insufficient_scope','quota_exceeded','network_error'] as const
export function classifyDriveOAuthError(error: unknown): typeof oauthErrors[number] | 'unknown' {
  try {
    const e = error as { response?: { data?: { error?: unknown }; status?: number }; code?: string; cause?: { code?: string } }
    const code = e?.response?.data?.error
    const reason = (code as { errors?: { reason?: string }[] } | undefined)?.errors?.[0]?.reason
    if (reason === 'insufficientPermissions') return 'insufficient_scope'
    if (['quotaExceeded','rateLimitExceeded','userRateLimitExceeded'].includes(reason || '') || e?.response?.status === 429) return 'quota_exceeded'
    if (['ECONNRESET','ENOTFOUND','ETIMEDOUT','ECONNREFUSED','EAI_AGAIN'].includes(e?.code || e?.cause?.code || '')) return 'network_error'
    return oauthErrors.find(c => c === code) ?? 'unknown'
  } catch { return 'unknown' }
}
function authFailure(error: unknown): never {
  if (error instanceof BeatSendError) throw error
  const code = classifyDriveOAuthError(error)
  return fail(['invalid_grant','deleted_client','insufficient_scope'].includes(code) ? 'AUTH_REQUIRED' : 'AUTH_TEMPORARILY_UNAVAILABLE',
    `Drive authentication failed (${code}).`)
}
function parse(raw?: Buffer): Saved {
  if (!raw) return {}
  try {
    const data = JSON.parse(raw.toString())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  return fail('AUTH_REQUIRED', 'Invalid Drive credentials.')
}
export function inspectDrive(file: string) {
  const data = parse(readPrivateFile(file))
  const { expiry_date, refresh_token_expires_in: lifetime, scope, account_email } = data
  const testing = typeof lifetime === 'number' && lifetime >= 0 && lifetime <= 691200
  return {
    hasRefreshToken: !!data.refresh_token, expiry_date: typeof expiry_date === 'number' ? expiry_date : null,
    refresh_token_expires_in: typeof lifetime === 'number' ? lifetime : null,
    scope: typeof scope === 'string' ? scope : null, account_email: typeof account_email === 'string' ? account_email : null,
    testing, advice: testing ? 'Short-lived refresh token. Switch the OAuth app from Testing to In Production in Google Cloud Console, then reconnect.' : undefined,
  }
}
function replace(file: string, previous: Buffer | undefined, data: Saved, backup = false) {
  const lock = file + '.lock'
  let fd: number
  try { fd = fs.openSync(lock, 'wx', 0o600) }
  catch { return fail('AUTH_TEMPORARILY_UNAVAILABLE', 'Drive credentials are busy or unavailable.') }
  try {
    const unchanged = () => {
      const current = readPrivateFile(file)
      if (previous ? !current?.equals(previous) : current !== undefined)
        fail('AUTH_TEMPORARILY_UNAVAILABLE', 'Saved credentials changed. Restart the operation.')
    }
    unchanged()
    const backupPath = backup && previous ? path.join(path.dirname(file), `drive-oauth.previous.${randomUUID()}.json`) : undefined
    if (backupPath && previous) writePrivate(backupPath, previous)
    unchanged()
    atomicJSON(file, data)
    return backupPath
  } finally { fs.closeSync(fd); fs.unlinkSync(lock) }
}
type ClientFactory = (id: string, secret: string) => Pick<OAuth2Client, 'setCredentials' | 'refreshAccessToken'>
export class DriveOAuth {
  private client?: ReturnType<ClientFactory>
  private previous?: Buffer
  private pending?: Promise<string>
  constructor(private p: Paths, private factory: ClientFactory = (id, secret) => new OAuth2Client(id, secret)) {}
  accessToken() {
    return this.pending ??= this.refresh().finally(() => { this.pending = undefined })
  }
  private async refresh() {
    const file = this.p.credentialPath
    const previous = readPrivateFile(file)
    const data = parse(previous)
    const get = environment(this.p)
    const account = get(settings.driveUser)
    if (account && data.account_email && account.toLowerCase() !== data.account_email.toLowerCase())
      fail('AUTH_ACCOUNT_MISMATCH', 'Saved Drive account differs from configuration.')
    if (data.scope && data.scope !== driveScope) fail('AUTH_REQUIRED', 'Review Drive scope and reconnect.')
    if (data.access_token && typeof data.expiry_date === 'number' && data.expiry_date > Date.now() + refreshWindow) return data.access_token
    const id = data.client_id || get(settings.googleId)
    const secret = data.client_secret || get(settings.googleSecret)
    if (!data.refresh_token || !id || !secret) fail('AUTH_REQUIRED', 'Reconnect Drive first.')
    try {
      if (!this.client || !previous?.equals(this.previous ?? Buffer.alloc(0))) this.client = this.factory(id, secret)
      this.client.setCredentials({ refresh_token: data.refresh_token })
      const { credentials } = await this.client.refreshAccessToken()
      if (!credentials.access_token || (credentials.scope && credentials.scope !== driveScope))
        fail('AUTH_REQUIRED', 'Invalid Drive refresh response.')
      const saved = { ...data, ...credentials, client_id: id, client_secret: secret,
        scope: credentials.scope || data.scope, refresh_token: credentials.refresh_token || data.refresh_token,
        expiry_date: credentials.expiry_date ?? Date.now() + 3600000 }
      replace(file, previous, saved)
      this.previous = readPrivateFile(file)
      return credentials.access_token
    } catch (e) { return authFailure(e) }
  }
}
const brokers = new Map<string, DriveOAuth>()
export function driveOAuth(p: Paths) {
  const broker = brokers.get(p.credentialPath) ?? new DriveOAuth(p)
  brokers.set(p.credentialPath, broker)
  return broker
}
export async function driveAccount(access: string, request = fetch): Promise<string> {
  const result = await request(`${driveBase}/about?fields=user(emailAddress)`, {
    headers: { Authorization: `Bearer ${access}` }, redirect: 'error',
  })
  const email = result.ok && (await result.json()).user?.emailAddress
  if (!email) fail('AUTH_REQUIRED', 'Could not verify Drive account.')
  return validateEmail(email)
}
interface Review { account: string; clientId: string; appName: string }
interface Dependencies {
  approve: (plan: Review & { scope: string; credentialPath: string }) => Promise<boolean>
  consent?: (url: string) => Promise<URL>
  request?: typeof fetch
}
function consent(url: string): Promise<URL> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      let result: URL
      try { result = new URL(req.url || '/', callback) }
      catch { res.writeHead(400).end(); return }
      if (result.pathname !== new URL(callback).pathname) { res.writeHead(404).end(); return }
      res.end('Return to BeatSend for verification.')
      finish(result)
    })
    const timer = setTimeout(() => finish(), 300000)
    function finish(result?: URL) {
      clearTimeout(timer)
      server.close()
      if (result) resolve(result)
      else reject(new BeatSendError('AUTH_REQUIRED', 'Local consent failed or timed out.'))
    }
    server.on('error', () => finish())
    server.listen(Number(new URL(callback).port), '127.0.0.1', () => {
      try { execFileSync('open', [url], { stdio: 'ignore', shell: false }) }
      catch {
        if (process.stderr.isTTY) process.stderr.write(`Consent URL: ${url}\n`)
        else finish()
      }
    })
  })
}
type ReconnectInput = (Review & { useExisting?: false }) | { useExisting: true; appName?: string }

function reconnectConfig(p: Paths) {
  const previous = readPrivateFile(p.credentialPath)
  const saved = parse(previous)
  const get = environment(p)
  const id = get(settings.googleId)
  const user = get(settings.driveUser)
  const clientId = id || saved.client_id
  const account = user || saved.account_email
  const secret = get(settings.googleSecret) || saved.client_secret
  if (typeof clientId !== 'string' || !clientId || typeof account !== 'string' || !account ||
      (id && saved.client_id !== undefined && id !== saved.client_id) ||
      (user && saved.account_email !== undefined && (typeof saved.account_email !== 'string' ||
        user.toLowerCase() !== saved.account_email.toLowerCase())))
    fail('AUTH_ACCOUNT_MISMATCH', 'Drive identity is incomplete or conflicting.')
  return { previous, clientId, account, secret }
}

export async function driveReconnect(mode: 'plan' | 'reconnect', review: ReconnectInput, p: Paths, deps: Dependencies) {
  if (review.useExisting && ('account' in review || 'clientId' in review))
    invalid('Omit the explicit identity when using existing settings.')
  const identity = review.useExisting ? reconnectConfig(p) : review
  const { account, clientId } = identity
  const appName = review.useExisting ? review.appName ?? readProducer(p).driveAppName : review.appName
  validateEmail(account)
  if (typeof clientId !== 'string' || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
      typeof appName !== 'string' || !appName.trim() || /[\p{Cc}\p{Cf}]/u.test(appName))
    invalid('Review the client ID and consent app name.')
  const plan = { account, clientId, appName, scope: driveScope, credentialPath: p.credentialPath, offlineAccess: true,
    privateBackup: true, instruction: 'Verify the exact app and account on Google consent. Cancel on any mismatch.' }
  if (mode === 'plan') return plan
  if (mode !== 'reconnect' || !await deps.approve(plan)) fail('APPROVAL_REQUIRED', 'Drive reconnect cancelled.')
  const config = reconnectConfig(p)
  const { previous, secret } = config
  if (typeof secret !== 'string' || !secret.trim() || config.clientId !== clientId ||
      config.account.toLowerCase() !== account.toLowerCase())
    fail('AUTH_ACCOUNT_MISMATCH', 'Saved configuration differs from review or is incomplete.')
  if ('previous' in identity && (previous ? !identity.previous?.equals(previous) : identity.previous !== undefined))
    fail('AUTH_TEMPORARILY_UNAVAILABLE', 'Saved credentials changed. Restart the operation.')
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const params = new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code', scope: driveScope,
    access_type: 'offline', prompt: 'consent', login_hint: account, state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url') })
  const request = deps.request ?? fetch
  try {
    const result = await (deps.consent ?? consent)('https://accounts.google.com/o/oauth2/v2/auth?' + params)
    const query = result.searchParams
    const code = query.get('code')
    if (result.origin + result.pathname !== callback || query.get('state') !== state || !code ||
        query.getAll('state').length !== 1 || query.getAll('code').length !== 1 || query.has('error'))
      fail('AUTH_REQUIRED', 'Invalid or denied Google callback.')
    const response = await request('https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error', body: new URLSearchParams({ code, code_verifier: verifier, client_id: clientId,
        client_secret: secret, redirect_uri: callback, grant_type: 'authorization_code' }),
    })
    const tokens: Saved = response.ok ? await response.json() : {}
    if (typeof tokens.access_token !== 'string' || !tokens.access_token ||
        typeof tokens.refresh_token !== 'string' || !tokens.refresh_token || tokens.scope !== driveScope)
      fail('AUTH_REQUIRED', 'Google must return reusable credentials with exactly drive.file access.')
    if ((await driveAccount(tokens.access_token, request)).toLowerCase() !== account.toLowerCase())
      fail('AUTH_ACCOUNT_MISMATCH', 'Google approved a different account.')
    const backupPath = replace(p.credentialPath, previous, { ...tokens, client_id: clientId, client_secret: secret,
      account_email: account, expiry_date: Date.now() + (tokens.expires_in || 3600) * 1000 }, true)
    return { connected: true, account, backupPath }
  } catch (e) { return authFailure(e) }
}

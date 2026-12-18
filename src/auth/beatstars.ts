import { producerKeychain, type Keychain, type Tokens } from './keychain'
import { studioClient, refreshWindow } from './environment'
import type { Paths } from '../config/paths'
import { fail } from '../domain/errors'
import { api, post } from '../adapters/beatstars-http'

const tokenEndpoint = api + '/auth/oauth/token'
type Store = Pick<Keychain, 'getTokens' | 'saveTokens'>
type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; code?: string; error?: string; message?: string }

export class BeatStarsAuth {
  private pending?: Promise<string>
  private cached?: Tokens
  constructor(private p: Paths, private store: Store = producerKeychain(p), private request = fetch) {}

  private async exchange(fields: Record<string,string>, onMfa?: () => Promise<string>): Promise<string> {
    const { client_id, client_secret } = studioClient(this.p)
    const result = await post(this.request, tokenEndpoint, new URLSearchParams({ ...fields, client_id, client_secret }))
    const data: TokenResponse = result.data
    if (!result.ok && onMfa && result.mfa) {
      const pin = await onMfa()
      if (!/^\d{4,10}$/.test(pin)) fail('INVALID_INPUT', 'Invalid MFA code.')
      const verification = await post(this.request, api + '/auth/graphql', JSON.stringify({
        query: 'mutation verifyMfa($verifyMfaRequest: VerifyMfaRequestInput!) { verifyMfa(verifyMfaRequest: $verifyMfaRequest) }',
        variables: { verifyMfaRequest: { identifier: fields.username, pin } },
      }))
      if (!verification.ok || verification.data.errors || !verification.data.data?.verifyMfa)
        fail('AUTH_REQUIRED', 'MFA failed.')
      return this.exchange(fields)
    }
    const refreshToken = data.refresh_token || fields.refresh_token
    if (!result.ok || typeof data.access_token !== 'string' || !data.access_token ||
        typeof refreshToken !== 'string' || !refreshToken ||
        (data.expires_in !== undefined && (!Number.isFinite(data.expires_in) || data.expires_in <= 0)))
      fail('AUTH_REQUIRED', 'Run auth beatstars-login explicitly. MFA may be required.')
    const updatedAt = Date.now()
    const tokens = { accessToken: data.access_token, refreshToken, updatedAt, expiresAt: updatedAt + (data.expires_in || 3600) * 1000 }
    this.store.saveTokens(tokens)
    this.cached = tokens
    return tokens.accessToken
  }
  authenticateWithPassword(username: string, password: string, onMfaChallenge?: () => Promise<string>) {
    return this.exchange({ grant_type: 'password', username, password }, onMfaChallenge)
  }
  async getAccessToken({ allowReauthentication = false, forceRefresh = false }: { allowReauthentication?: false; forceRefresh?: boolean } = {}) {
    if (allowReauthentication) fail('INVALID_INPUT', 'Use explicit BeatStars login.')
    if (this.pending) return this.pending
    const t = this.cached ?? this.store.getTokens()
    if (!forceRefresh && t.accessToken && t.expiresAt > Date.now() + refreshWindow) return t.accessToken
    if (!t.refreshToken) fail('AUTH_REQUIRED', 'BeatStars refresh credentials unavailable.')
    return this.pending = this.exchange({ grant_type: 'refresh_token', refresh_token: t.refreshToken })
      .finally(() => { this.pending = undefined })
  }
}

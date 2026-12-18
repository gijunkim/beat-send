import { fail } from '../domain/errors'

export const api = 'https://core.prod.beatstars.net'
// Identify this client explicitly. The gateway can reject Node's default
// request headers before OAuth or Studio returns a JSON response.
const apiHeaders = { Accept: 'application/json', 'User-Agent': `BeatSend/${require('../../package.json').version} (macOS)` }

export async function post(request: typeof fetch, url: string, body: string | URLSearchParams, token?: string) {
  let response: Response
  try {
    response = await request(url, { method: 'POST', redirect: 'error', body,
      headers: { ...apiHeaders,
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
  } catch { return fail('AUTH_TEMPORARILY_UNAVAILABLE', 'BeatStars is unavailable.') }
  if (response.status >= 500 || response.status === 429)
    fail('AUTH_TEMPORARILY_UNAVAILABLE', 'BeatStars is unavailable.')
  const data = await response.json().catch(() => null)
  // A gateway denial may have no JSON body. Preserve explicit OAuth challenges.
  const mfa = [data?.code, data?.message, data?.error].includes('MFA_VERIFICATION_ACTION')
  if (response.status === 403 && !mfa && data?.error !== 'invalid_grant')
    fail('BEATSTARS_ACCESS_DENIED', 'BeatStars refused access (HTTP 403). Check integration access before retrying. Use --wav and, when required, --stems for local preparation.')
  if (!data || typeof data !== 'object' || Array.isArray(data))
    fail('AUTH_TEMPORARILY_UNAVAILABLE', 'Invalid BeatStars response.')
  return { ok: response.ok, data, mfa }
}

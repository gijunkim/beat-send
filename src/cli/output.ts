import { BeatSendError, redact } from '../domain/errors'

export function formatOutput(data: unknown, json: boolean) {
  const safe = JSON.stringify(data, (key, value) => {
    if (/^(access_?token|refresh_?token|client_?secret|password|authorization|signedUrl|mfa)$/i.test(key)) return '[redacted]'
    return typeof value === 'string' ? redact(value) : value
  }, json ? undefined : 2)
  if (json) return safe
  return Object.entries(JSON.parse(safe)).map(([key,value]) =>
    `${key}  ${typeof value === 'object' ? JSON.stringify(value,null,2) : value}`).join('\n')
}
export function reportFailure(e: unknown, json: boolean) {
  const error = e instanceof BeatSendError ? e : new BeatSendError('AUTH_TEMPORARILY_UNAVAILABLE',
    'Operation failed. Check local access and service availability. Inspect order status before retrying.')
  const output = formatOutput({ ok: false, code: error.code, message: error.message }, json)
  if (json) console.log(output)
  else console.error(output)
  return error.exitCode
}

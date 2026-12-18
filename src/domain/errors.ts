import type { ErrorCode } from '../config/commands'

export class BeatSendError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly exitCode = code === 'INVALID_INPUT' ? 2 : 1) {
    super(message)
    this.name = 'BeatSendError'
  }
}
export function fail(code: ErrorCode, message: string): never { throw new BeatSendError(code, message) }
export function invalid(message: string): never { return fail('INVALID_INPUT', message) }

export function redact(input: string) {
  return input.replace(/https?:\/\/\S+\?\S+/gi, '[redacted URL]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/((?:token|password|secret|authorization|code_verifier|signature|api[_-]?key)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,]+)/gi, '$1[redacted]')
    .replace(/\b(?:ya29\.|1\/\/|eyJ)[\w./+-]+/g, '[redacted]')
}

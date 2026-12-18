import type { Paths } from '../config/paths'
import { readProducer, validService } from '../config/producer'
import { execFileSync } from 'node:child_process'
import { fail } from '../domain/errors'

export interface Tokens { accessToken: string; refreshToken: string; expiresAt: number; updatedAt: number }
type Runner = (command: string, args: string[], input?: string) => string
const security = '/usr/bin/security'
export function producerKeychain(p: Paths) {
  return new Keychain(undefined, readProducer(p).keychainService)
}
const accounts = {
  user: 'beatstars-username', password: 'beatstars-password', tokens: 'beatstars-tokens',
  access: 'beatstars-access-token', refresh: 'beatstars-refresh-token',
}
const run: Runner = (cmd, args, input) => execFileSync(cmd, args, {
  input, encoding: 'utf8', shell: false, stdio: ['pipe','pipe','pipe'],
})
export class Keychain {
  constructor(private runner: Runner = run, private service = 'beat-send') {
    if (!validService(service)) fail('INVALID_INPUT', 'Invalid Keychain service.')
  }
  private read(account: string, presence = false) {
    try {
      const value = this.runner(security, ['find-generic-password','-s', this.service,'-a',account, ...presence ? [] : ['-w']])
      return presence ? 'present' : value.replace(/\r?\n$/, '')
    } catch { return '' }
  }
  private save(account: string, value: string) {
    // Only validated identifiers and hex enter the interactive command. Keep secrets off argv.
    if (!Object.values(accounts).includes(account)) fail('AUTH_REQUIRED', 'Unknown Keychain item.')
    const hex = Buffer.from(value, 'utf8').toString('hex')
    const line = `add-generic-password -U -s ${this.service} -a ${account} -X ${hex}\n`
    // security -i truncates long lines before executing them.
    if (line.length >= 4096) fail('AUTH_REQUIRED', 'Keychain update exceeds the safe input length.')
    try {
      this.runner(security, ['-i'], line)
      if (this.read(account) !== value) throw new Error()
    } catch { fail('AUTH_REQUIRED', 'Keychain update failed.') }
  }
  presence() {
    const has = (account: string) => !!this.read(account, true)
    return { credentials: has(accounts.user) && has(accounts.password), structuredTokens: has(accounts.tokens),
      legacyRefresh: has(accounts.refresh), legacyAccess: has(accounts.access) }
  }
  saveCredentials(username: string, password: string) {
    if (!username || !password) fail('INVALID_INPUT', 'Both login fields are required.')
    this.save(accounts.user, username)
    this.save(accounts.password, password)
  }
  credentials() {
    const username = this.read(accounts.user), password = this.read(accounts.password)
    if (!username || !password) fail('AUTH_REQUIRED', 'Run auth beatstars-setup first.')
    return { username, password }
  }
  getTokens(): Tokens {
    const raw = this.read(accounts.tokens)
    if (raw) {
      try {
        const t: Tokens = JSON.parse(raw)
        if (typeof t.accessToken === 'string' && typeof t.refreshToken === 'string' && Number.isFinite(t.expiresAt)) return t
      } catch {}
      fail('AUTH_REQUIRED', 'Invalid BeatStars token record.')
    }
    return { accessToken: this.read(accounts.access), refreshToken: this.read(accounts.refresh), expiresAt: 0, updatedAt: 0 }
  }
  saveTokens(tokens: Tokens) { this.save(accounts.tokens, JSON.stringify(tokens)) }
}

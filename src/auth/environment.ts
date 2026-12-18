import { readPrivateFile } from './private-file'
import { fail } from '../domain/errors'
import { parse } from 'dotenv'
import type { Paths } from '../config/paths'
export const settings = {
  gmailUser: 'GMAIL_USER', gmailPassword: 'GMAIL_APP_PASSWORD',
  driveUser: 'GOOGLE_DRIVE_USER', googleId: 'GOOGLE_OAUTH_CLIENT_ID', googleSecret: 'GOOGLE_OAUTH_CLIENT_SECRET',
  studioId: 'BEATSTARS_CLIENT_ID', studioSecret: 'BEATSTARS_CLIENT_SECRET',
} as const
type Setting = typeof settings[keyof typeof settings]

export const refreshWindow = 5 * 60 * 1000

// Called lazily by the selected adapter, never by help, explicit Drive plans, delivery planning or offline checks.
export function environment(p: Paths) {
  const raw = readPrivateFile(p.envPath)
  const config = raw ? parse(raw) : {}
  return (key: Setting) => process.env[key] ?? config[key] ?? ''
}
export type Environment = ReturnType<typeof environment>

export function studioClient(p: Paths) {
  const get = environment(p)
  let client_id = get(settings.studioId), client_secret = get(settings.studioSecret)
  if (!client_id || !client_secret) {
    const raw = readPrivateFile(p.beatstarsClientPath)
    try {
      const local = JSON.parse(raw?.toString('utf8') ?? '{}')
      client_id ||= local.clientId
      client_secret ||= local.clientSecret
      if (typeof client_id !== 'string' || !client_id.trim() ||
          typeof client_secret !== 'string' || !client_secret.trim()) throw new Error()
    } catch {
      fail('AUTH_REQUIRED', 'Configure the BeatStars OAuth client or check beatstars-client.json.')
    }
  }
  return { client_id, client_secret }
}

import { readPrivateFile } from '../auth/private-file'
import { invalid } from '../domain/errors'
import type { LicenseType } from '../domain/types'
import { isLicense } from './licenses'
import type { Paths } from './paths'

export const languages = ['en','ko'] as const
export const currencies = ['USD','EUR','GBP','CAD','AUD','JPY','KRW'] as const
export type Currency = typeof currencies[number]
export type Producer = {
  name: string
  language: typeof languages[number]
  currency: Currency
  instagram?: string
  keychainService: string
  driveAppName: string
  terms: Partial<Record<LicenseType, string[]>>
}

function line(value: unknown, max: number): value is string {
  return typeof value === 'string' && !!value.trim() && value === value.trim() &&
    value.length <= max && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
}
export function validService(value: unknown) {
  return line(value, 90) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value)
}
export function validateProducer(value: unknown): Producer {
  const p = value as Producer
  if (!p || !line(p.name, 60) || /[/\\]/.test(p.name) || !languages.includes(p.language) ||
      !currencies.includes(p.currency) || !line(p.driveAppName, 100) ||
      !validService(p.keychainService) ||
      (p.instagram !== undefined && (!line(p.instagram,30) || !/^[a-zA-Z0-9._]+$/.test(p.instagram))) ||
      !p.terms || typeof p.terms !== 'object' || Array.isArray(p.terms) ||
      !Object.entries(p.terms).every(([tier,items]) => isLicense(tier) && Array.isArray(items) &&
        items.length <= 20 && items.every(item => line(item,500))))
    invalid('Check producer name, language, currency, Instagram handle, services and license summaries.')
  return p
}
export function readProducer(p: Paths): Producer {
  const raw = readPrivateFile(p.profilePath)
  if (!raw) return invalid('Producer profile missing. Run beat-send init for a new library or restore your existing profile.')
  let data: unknown
  try { data = JSON.parse(raw.toString()) }
  catch { return invalid('Producer profile must be valid JSON.') }
  return validateProducer(data)
}

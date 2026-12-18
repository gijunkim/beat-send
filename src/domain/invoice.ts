import path from 'node:path'
import fs from 'node:fs'
import type { Currency } from '../config/producer'
import { LICENSE_TIERS } from '../config/licenses'
import { files } from '../config/paths'
import { atomicJSON, readJSON } from './storage'
import { fail } from './errors'
import type { LicenseType } from './types'
import { validatePrice } from './validation'

const pad = (n: number) => String(n).padStart(2, '0')
export function formatInvoiceNumber(tier: LicenseType, counter: number, date = new Date()) {
  return LICENSE_TIERS[tier].invoicePrefix + pad(date.getMonth() + 1) + pad(date.getDate()) +
    pad(date.getFullYear() % 100) + pad(counter)
}
export function formatLicenseDate(d = new Date()) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
export function formatPrice(price: number, currency: Currency) {
  return new Intl.NumberFormat(currency === 'KRW' ? 'ko-KR' : 'en-US', { style:'currency', currency })
    .format(validatePrice(price, currency))
}
export function readCounter(dataDir: string) {
  try {
    const store = readJSON<{ counters: Record<string, number> }>(path.join(dataDir, files.counter))
    if (Object.values(LICENSE_TIERS).every(({ invoicePrefix }) => {
      const n = store.counters[invoicePrefix]
      return Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER
    })) return store
  } catch {}
  return fail('RECONCILIATION_REQUIRED', 'Check invoice counters before sending.')
}
export function reserveNextInvoiceNumber(dataDir: string, tier: LicenseType, date = new Date()) {
  const file = path.join(dataDir, files.counter)
  const lock = file + '.lock'
  let fd: number
  try { fd = fs.openSync(lock, 'wx', 0o600) }
  catch { return fail('DELIVERY_BUSY', 'Invoice counter is locked or unavailable.') }
  try {
    const store = readCounter(dataDir)
    const number = formatInvoiceNumber(tier, ++store.counters[LICENSE_TIERS[tier].invoicePrefix], date)
    atomicJSON(file, store)
    return number
  } finally { fs.closeSync(fd); fs.unlinkSync(lock) }
}

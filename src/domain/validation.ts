import type { Currency } from '../config/producer'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { parseLicenseType } from '../config/licenses'
import { invalid, fail } from './errors'
import type { Asset, AssetKind, DeliveryIdentity, Order } from './types'

function field(s: string, label: string, max: number) {
  if (typeof s !== 'string' || !s.trim() || s.length > max || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)) invalid(`Invalid ${label}.`)
  return s.trim()
}
export function validateEmail(value: string) {
  const email = field(value, 'email', 254)
  const [local, domain, ...rest] = email.split('@')
  if (email !== value || rest.length || !domain || local.length > 64 ||
      !/^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*$/.test(local) ||
      !/^[a-zA-Z]{2,63}$/.test(domain.split('.').at(-1)!) || !domain.includes('.') ||
      domain.split('.').some(part => !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(part)))
    invalid('One valid mailbox is required.')
  return email
}
export function validateOrderId(id: string) { return field(id, 'order ID', 350) }
export function validateBeatName(name: string) {
  const beat = field(name, 'beat name', 180)
  if (/[/\\]|^\.{1,2}$/.test(beat) || Buffer.byteLength(beat) > 210) invalid('Unsafe beat name.')
  return beat
}
export function validateCustomerName(name: string) { return field(name, 'customer name', 150) }
export function validatePrice(value: number, currency: Currency) {
  const decimals = currency === 'JPY' || currency === 'KRW' ? 0 : 2
  if (!Number.isFinite(value) || value < 0 || value >= 1e12 || Number(value.toFixed(decimals)) !== value)
    invalid(`Enter a non-negative ${currency} amount with at most ${decimals} decimal places.`)
  return value
}
export function validateCustomMessage(value?: string) {
  if (value === undefined) return
  if (typeof value !== 'string' || !value.trim() || value.length > 4000 ||
      /[\p{Cc}\p{Cf}]/u.test(value.replace(/\r?\n/g, ''))) invalid('Invalid custom message.')
  return value.replace(/\r\n/g, '\n')
}
export function validateIdentity(i: DeliveryIdentity): DeliveryIdentity {
  return { sourceOrderId: validateOrderId(i.sourceOrderId), customerEmail: validateEmail(i.customerEmail),
    licenseType: parseLicenseType(i.licenseType), beatName: validateBeatName(i.beatName) }
}
export function validateOrder(o: Order, currency: Currency): Order {
  return { ...validateIdentity(o), customerName: validateCustomerName(o.customerName),
    price: validatePrice(o.price, currency), customMessage: validateCustomMessage(o.customMessage) }
}
function httpsUrl(s: string) {
  if (typeof s !== 'string' || !/^https:\/\/[a-z0-9.-]+\/[^\s<>"\\]+$/i.test(s)) invalid('Unsafe HTTPS link.')
  try { return new URL(s) } catch { return invalid('Malformed URL.') }
}
export function validateDriveLink(link: string) {
  const url = httpsUrl(link)
  if (url.hostname !== 'drive.google.com' || url.pathname === '/') invalid('Expected a Drive file link.')
  return link
}
export function validateSignedUrl(link: string) {
  const url = httpsUrl(link)
  if (!/^(?:[a-z0-9-]+\.)*s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname) ||
      !(url.searchParams.get('X-Amz-Signature') || url.searchParams.get('Signature')))
    fail('ASSET_INVALID', 'Expected a signed S3 link.')
  return link
}
export function validateId(id: string) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)) invalid('Invalid resource ID.')
  return id
}
export function validateHeader(kind: AssetKind | 'pdf', header: Buffer, size = header.length) {
  const start = header.toString('latin1', 0, 4)
  const valid = kind === 'wav' ? size >= 44 && ['RIFF', 'RF64', 'BW64'].includes(start) && header.toString('latin1', 8, 12) === 'WAVE'
    : kind === 'stems' ? start === 'PK\x03\x04' : header.toString('latin1', 0, 5) === '%PDF-'
  if (!valid) fail('ASSET_INVALID', `Invalid ${kind} file header.`)
}
export async function inspectAsset(file: string, kind: AssetKind): Promise<Asset> {
  if (!fs.existsSync(file)) fail('ASSET_MISSING', `Missing ${kind} file.`)
  if (!fs.lstatSync(file).isFile()) fail('ASSET_INVALID', 'A regular file is required.')
  const hash = createHash('sha256')
  let bytes = 0
  const head = Buffer.alloc(12)
  for await (const chunk of fs.createReadStream(file)) {
    if (bytes < head.length) chunk.copy(head, bytes)
    bytes += chunk.length
    hash.update(chunk)
  }
  validateHeader(kind, head, bytes)
  return { kind, bytes, sha256: hash.digest('hex') }
}

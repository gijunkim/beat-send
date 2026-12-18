import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { files, paths } from '../config/paths'
import { isLicense } from '../config/licenses'
import { BeatSendError, fail } from './errors'
import { atomicJSON, readJSON, writePrivate } from './storage'
import type { DeliveryIdentity, SmtpReceipt, HistoryEntry } from './types'
import { validateIdentity } from './validation'

export { BeatSendError as DeliveryGuardError }
export type { DeliveryIdentity, SmtpReceipt } from './types'
const statuses = ['claimed', 'sending', 'sent', 'sent_verified', 'uncertain', 'failed_pre_send'] as const
interface Receipt extends DeliveryIdentity {
  status: typeof statuses[number]
  attemptId: string
  startedAt: string
  updatedAt: string
  messageId: string
  smtpReceipt?: SmtpReceipt
  invoiceNumber?: string | null
}
interface Ledger { schemaVersion: 1; receipts: Receipt[]; reconciliations?: unknown }
type History = { deliveries: DeliveryIdentity[] }
interface GuardOptions { dataDirectory?: string }
export interface DeliveryAttempt {
  messageId: string
  markSending(): void
  markSent(smtp: SmtpReceipt, invoiceNumber: string): void
}
const folder = (options: GuardOptions) => options.dataDirectory ?? paths().dataDir
function reconcile(message: string): never { return fail('RECONCILIATION_REQUIRED', message) }
function same(a: DeliveryIdentity, b: DeliveryIdentity) {
  const normalize = (s: string) => s.trim().normalize('NFKC').toLowerCase()
  return normalize(a.customerEmail) === normalize(b.customerEmail) &&
    normalize(a.beatName) === normalize(b.beatName) && a.licenseType === b.licenseType
}
const text = (s: unknown) => typeof s === 'string' && !!s.trim()
function valid(r: DeliveryIdentity) {
  return text(r.customerEmail) && text(r.beatName) && isLicense(r.licenseType)
}
export function readLedger(dir: string) {
  try {
    const ledger = readJSON<Ledger>(path.join(dir, files.ledger))
    if (ledger.schemaVersion === 1 && Array.isArray(ledger.receipts) &&
      ledger.receipts.every(r => valid(r) && text(r.sourceOrderId) && text(r.attemptId) && statuses.includes(r.status)))
      return ledger
  } catch {}
  return reconcile('Receipt store missing or invalid. Reconcile before sending.')
}
export function readHistory(dir: string) {
  try {
    const history = readJSON<History>(path.join(dir, files.history))
    if (Array.isArray(history.deliveries) && history.deliveries.every(r =>
      valid(r) && (r.sourceOrderId == null || typeof r.sourceOrderId === 'string'))) return history
  } catch {}
  return reconcile('Delivery history missing or invalid. Reconcile before sending.')
}
export function appendDeliveryHistory(dir: string, entry: HistoryEntry) {
  try {
    const history = readHistory(dir)
    history.deliveries.push(entry)
    atomicJSON(path.join(dir, files.history), history)
  } catch { fail('HISTORY_REPAIR_REQUIRED', 'SMTP accepted. Repair delivery history without resending.') }
}
function check(input: DeliveryIdentity, dir: string) {
  let identity: DeliveryIdentity
  try { identity = validateIdentity({ ...input, customerEmail: input.customerEmail.trim() }) }
  catch { return reconcile('A verified, complete order identity is required.') }
  const ledger = readLedger(dir)
  const matches = ledger.receipts.filter(r => r.sourceOrderId.trim() === identity.sourceOrderId)
  if (matches.length > 1) reconcile('Multiple receipts for the same order.')
  const prior = matches[0]
  if (prior) {
    if (!same(prior, identity)) reconcile('Order details conflict with an existing receipt.')
    if (['sent', 'sent_verified'].includes(prior.status)) fail('ALREADY_DELIVERED', 'This order was already sent.')
    if (prior.status !== 'failed_pre_send' || prior.smtpReceipt)
      reconcile('Reconcile the earlier attempt using its saved Message-ID.')
  }
  for (const old of readHistory(dir).deliveries) {
    if (old.sourceOrderId?.trim() === identity.sourceOrderId || (!old.sourceOrderId?.trim() && same(old, identity)))
      reconcile('Ambiguous historical delivery. Check the original order reference.')
  }
  return { identity, ledger, prior }
}
export function inspectLock(dir: string) {
  const lock = path.join(dir, files.lock)
  try {
    const { pid } = readJSON<{ pid: number }>(lock)
    if (!Number.isSafeInteger(pid) || pid <= 0) reconcile('Invalid lock owner.')
    try { process.kill(pid, 0) } catch { reconcile('Interrupted delivery. Reconcile before removing the lock.') }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    return reconcile('Delivery lock owner cannot be verified. Reconcile before sending.')
  }
  fail('DELIVERY_BUSY', 'Another delivery is in progress.')
}
export function assertDeliveryEligible(input: DeliveryIdentity, options: GuardOptions = {}) {
  check(input, folder(options))
  inspectLock(folder(options))
}
export function verifyReceipt(smtp: SmtpReceipt, messageId: string, email: string) {
  if (smtp.messageId !== messageId || !Array.isArray(smtp.accepted) || smtp.accepted.length !== 1 ||
      smtp.accepted[0]?.toLowerCase() !== email.toLowerCase() || !Array.isArray(smtp.rejected) || smtp.rejected.length ||
      !/^250(?:\s|-|$)/.test(smtp.response)) fail('SMTP_FAILED', 'SMTP acceptance could not be verified. Reconcile before retrying.')
}

export async function withDeliveryGuard<T>(input: DeliveryIdentity, work: (a: DeliveryAttempt) => Promise<T>, options: GuardOptions = {}) {
  const dir = folder(options)
  const lock = path.join(dir, files.lock)
  const token = randomUUID()
  assertDeliveryEligible(input, options)
  try {
    writePrivate(lock, JSON.stringify({ pid: process.pid, token, sourceOrderId: input.sourceOrderId, createdAt: new Date() }))
  } catch { inspectLock(dir); return reconcile('Cannot acquire delivery lock.') }
  function assertOwner() {
    try { if (readJSON<{ token: string }>(lock).token === token) return } catch {}
    reconcile('Delivery lock ownership changed. Reconcile before sending.')
  }
  try {
    const { identity, ledger, prior } = check(input, dir)
    const now = new Date().toISOString()
    const record: Receipt = { ...identity, attemptId: token, status: 'claimed', startedAt: now, updatedAt: now,
      messageId: `<beatsend-${token}@gmail.com>`, invoiceNumber: null }
    // Replace only a matching, known pre-submission failure. Keep every other v1 field intact.
    if (prior) ledger.receipts[ledger.receipts.indexOf(prior)] = record
    else ledger.receipts.push(record)
    let phase: Receipt['status'] = 'claimed'
    function update(status: Receipt['status']) {
      assertOwner()
      record.status = status
      record.updatedAt = new Date().toISOString()
      atomicJSON(path.join(dir, files.ledger), ledger)
      phase = status
    }
    // A normal process exit can still write synchronously. SIGKILL leaves the
    // durable sending marker and lock, both of which also block retries.
    const onExit = () => {
      if (phase === 'sending') {
        try { update('uncertain') } catch { /* keep sending and the lock */ }
      }
    }
    const current = () => phase
    update('claimed')
    process.once('exit', onExit)
    try {
      const result = await work({
        messageId: record.messageId,
        markSending() {
          if (phase !== 'claimed') reconcile('SMTP submission already started.')
          update('sending')
        },
        markSent(smtp, invoiceNumber) {
          if (phase !== 'sending' || !text(invoiceNumber)) reconcile('Invalid SMTP transition.')
          verifyReceipt(smtp, record.messageId, identity.customerEmail)
          record.smtpReceipt = smtp
          record.invoiceNumber = invoiceNumber
          update('sent')
        },
      })
      if (current() !== 'sent') reconcile('Missing SMTP confirmation.')
      return result
    } catch (error) {
      if (current() === 'claimed') update('failed_pre_send')
      if (current() === 'sending') {
        update('uncertain')
        reconcile('SMTP may have accepted this delivery. Check the saved Message-ID before retrying.')
      }
      throw error
    } finally { process.off('exit', onExit) }
  } finally {
    assertOwner()
    try { fs.unlinkSync(lock) } catch { reconcile('Cannot safely release delivery lock.') }
  }
}

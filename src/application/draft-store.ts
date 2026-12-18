import { waveform } from './waveform'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { draftFiles as names, type Paths } from '../config/paths'
import { LICENSE_TIERS } from '../config/licenses'
import { type Order, type Asset, type AssetKind } from '../domain/types'
import { fail, invalid } from '../domain/errors'
import { inspectAsset, validateHeader, validateOrder } from '../domain/validation'
import { json, readJSON, writePrivate } from '../domain/storage'
import { renderPreviewEmail } from '../templates/email-renderer'
import { localAssets } from '../config/assets'
import { readProducer, type Producer } from '../config/producer'
import { renderReview } from '../templates/review'
import { EMAIL } from '../templates/email-registry'

type Sources = Partial<Record<AssetKind, string>>
export interface Draft {
  draftId: string
  order: Order
  assets: Asset[]
  waveform: number[]
  effectiveDate: string
  invoiceNumber: string
  templateVersion: string
  producerHash: string
  templateHash: string | null
  pdfHash: string
  emailHash: string
  approvalDigest: string
}
type Approval = { draftId: string; approvalDigest: string; approvedAt: string }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const stale = (): never => fail('APPROVAL_STALE', 'Draft, producer profile or template changed. Prepare a new preview.')
function regular(file: string) {
  if (!fs.lstatSync(file).isFile()) stale()
  return fs.readFileSync(file)
}
function digestEmail(email: ReturnType<typeof renderPreviewEmail>) {
  return hash(JSON.stringify([email.subject, email.html, email.text]))
}
export function computeApprovalDigest(d: Omit<Draft,'approvalDigest'> & { approvalDigest?: string }) {
  // The persisted JSON snapshot is the approval contract, including future fields.
  // Preserve array order and normalize object keys without excluding nested values.
  const { approvalDigest: _, ...snapshot } = d
  return hash(JSON.stringify(snapshot, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
  }))
}
function suppliedPdf(file: string) {
  if (!file.toLowerCase().endsWith('.pdf') || !fs.existsSync(file)) invalid('Choose an existing license PDF.')
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 15 * 1024 * 1024) invalid('Choose a regular license PDF up to 15 MiB.')
  const pdf = fs.readFileSync(file)
  validateHeader('pdf', pdf)
  if (!pdf.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF'))
    fail('ASSET_INVALID', 'The license PDF appears incomplete.')
  return pdf
}

export class DraftStore {
  constructor(private p: Paths) {}
  private directory(id: string) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) invalid('Invalid draft ID.')
    return path.join(this.p.dataDir, 'drafts', id)
  }
  asset(id: string, kind: AssetKind) { return path.join(this.directory(id), localAssets[kind]) }
  producer(d: Draft) {
    const producer = readProducer(this.p)
    if (d.producerHash !== hash(json(producer))) stale()
    return producer
  }
  approvedPdf(d: Draft) {
    const pdf = regular(path.join(this.directory(d.draftId), names.pdf))
    if (d.templateHash !== null || hash(pdf) !== d.pdfHash) stale()
    return pdf
  }
  templateHash(order: Order) {
    try { return hash(regular(path.join(this.p.templatesDir, LICENSE_TIERS[order.licenseType].docxTemplate))) }
    catch { return fail('LICENSE_RENDER_FAILED', 'License template missing.') }
  }
  async create(order: Order, sources: Sources, effectiveDate: string, invoiceNumber: string,
               producer: Producer, license: string | (() => Promise<Buffer>)) {
    const draftId = randomUUID()
    const dir = this.directory(draftId)
    const parent = path.dirname(dir)
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 })
    if (!fs.lstatSync(parent).isDirectory()) invalid('Invalid draft root.')
    const tmp = fs.mkdtempSync(path.join(parent, '.preparing-'))
    fs.chmodSync(tmp, 0o700)
    try {
      const assets: Asset[] = []
      for (const kind of LICENSE_TIERS[order.licenseType].requiredAssets) {
        const source = sources[kind]
        if (!source || !fs.existsSync(source)) fail('ASSET_MISSING', `Missing ${kind} asset.`)
        if (!fs.lstatSync(source).isFile() || !source.toLowerCase().endsWith(path.extname(localAssets[kind])))
          fail('ASSET_INVALID', `Invalid ${kind} source.`)
        const dest = path.join(tmp, localAssets[kind])
        fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL)
        fs.chmodSync(dest, 0o600)
        assets.push(await inspectAsset(dest, kind))
      }
      const templateHash = typeof license === 'string' ? null : this.templateHash(order)
      const pdf = typeof license === 'string' ? suppliedPdf(license) : await license()
      validateHeader('pdf', pdf)
      if (templateHash !== null && this.templateHash(order) !== templateHash) stale()
      const email = renderPreviewEmail({ ...order, invoiceNumber }, producer)
      const content = { draftId, order, assets, effectiveDate, invoiceNumber,
        waveform: waveform(path.join(tmp, localAssets.wav)), templateVersion: email.templateVersion,
        producerHash: hash(json(producer)), templateHash, pdfHash: hash(pdf), emailHash: digestEmail(email) }
      const draft = { ...content, approvalDigest: computeApprovalDigest(content) }
      for (const [name, value] of Object.entries({ [names.draft]: json(draft), [names.html]: email.html,
        [names.text]: email.text, [names.pdf]: pdf, [names.preview]: renderReview(draft, producer) })) writePrivate(path.join(tmp, name), value)
      fs.renameSync(tmp, dir)
      return { draftId, approvalDigest: draft.approvalDigest, previewHtmlPath: path.join(dir, names.preview),
        emailSubmitted: false, approvalRequired: true }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  }
  // Receipt lookup must survive a profile change or an upgrade. A snapshot
  // alone never authorizes a send. Only load() checks the current inputs.
  snapshot(id: string) {
    const dir = this.directory(id)
    if (!fs.existsSync(dir)) fail('DRAFT_NOT_FOUND', 'Draft not found.')
    try {
      if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(path.dirname(dir)).isDirectory()) stale()
      const d: Draft = JSON.parse(regular(path.join(dir, names.draft)).toString())
      if (d.draftId !== id || computeApprovalDigest(d) !== d.approvalDigest) stale()
      return d
    } catch { return stale() }
  }
  async load(id: string) {
    const d = this.snapshot(id)
    const dir = this.directory(id)
    const read = (name: string) => regular(path.join(dir, name))
    try {
      const producer = this.producer(d)
      const order = validateOrder(d.order, producer.currency)
      const required = LICENSE_TIERS[order.licenseType].requiredAssets
      if (d.templateVersion !== EMAIL.version || (d.templateHash !== null && d.templateHash !== this.templateHash(order)) ||
          JSON.stringify(order) !== JSON.stringify(d.order) || d.assets.length !== required.length ||
          hash(read(names.pdf)) !== d.pdfHash ||
          read(names.preview).toString() !== renderReview(d, producer)) stale()
      const email = renderPreviewEmail({ ...order, invoiceNumber: d.invoiceNumber }, producer)
      if (digestEmail(email) !== d.emailHash || read(names.html).toString() !== email.html || read(names.text).toString() !== email.text) stale()
      for (const [index,kind] of required.entries()) {
        const actual = await inspectAsset(this.asset(id, kind), kind)
        if (JSON.stringify(actual) !== JSON.stringify(d.assets[index])) stale()
      }
      return d
    } catch { return stale() }
  }
  approval(d: Draft) {
    const file = path.join(this.directory(d.draftId), names.approval)
    if (!fs.existsSync(file)) return false
    try {
      const saved: Approval = JSON.parse(regular(file).toString())
      if (saved.draftId !== d.draftId || saved.approvalDigest !== d.approvalDigest || !saved.approvedAt) stale()
      return true
    } catch { return stale() }
  }
  async verifyApproved(d: Draft) {
    const current = await this.load(d.draftId)
    if (current.approvalDigest !== d.approvalDigest || !this.approval(current) || this.sent(d.draftId)) stale()
  }
  async approveDelivery(draftId: string, digestPrefix: string, confirm: boolean) {
    if (confirm !== true) fail('APPROVAL_REQUIRED', 'Explicit confirmation required.')
    const d = await this.load(draftId)
    if (!/^[0-9a-f]{12,64}$/.test(digestPrefix) || !d.approvalDigest.startsWith(digestPrefix)) stale()
    if (!this.approval(d)) writePrivate(path.join(this.directory(draftId), names.approval),
      json({ draftId, approvalDigest: d.approvalDigest, approvedAt: new Date().toISOString() }))
    return { draftId, approved: true, approvalDigest: d.approvalDigest, emailSubmitted: false }
  }
  markSent(id: string, invoiceNumber: string, messageId: string) {
    writePrivate(path.join(this.directory(id), names.sent), json({ invoiceNumber, messageId, sentAt: new Date() }))
  }
  sent(id: string) {
    const file = path.join(this.directory(id), names.sent)
    return fs.existsSync(file) ? readJSON<{ invoiceNumber: string; messageId: string }>(file) : undefined
  }
}

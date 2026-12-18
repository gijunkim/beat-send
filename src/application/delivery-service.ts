import { readProducer, type Currency } from '../config/producer'
import { randomBytes } from 'node:crypto'
import { LICENSE_TIERS } from '../config/licenses'
import { assetKinds } from '../config/assets'
import { paths } from '../config/paths'
import { assertDeliveryEligible, withDeliveryGuard, appendDeliveryHistory, readLedger } from '../domain/delivery-guard'
import { validateOrder, validateIdentity, validateHeader } from '../domain/validation'
import { BeatSendError, fail, invalid } from '../domain/errors'
import { lookupBeat, readCatalog } from '../domain/catalog'
import { formatLicenseDate, reserveNextInvoiceNumber } from '../domain/invoice'
import type { Order, PrepareInput, DeliveryIdentity, AssetKind } from '../domain/types'
import { BeatStars } from '../adapters/beatstars'
import { stageFiles, type DeliveryDrive } from './delivery-files'
import { GoogleDrive } from '../adapters/google-drive'
import { gmail } from '../adapters/gmail'
import { renderLicense } from '../adapters/license-pdf'
import { driveOAuth } from '../auth/drive-oauth'
import { environment } from '../auth/environment'
import { renderEmail } from '../templates/email-renderer'
import { DraftStore, type Draft } from './draft-store'

interface Adapters {
  beats: Pick<BeatStars, 'acquire'>
  drive: DeliveryDrive
  mail: () => Pick<ReturnType<typeof gmail>, 'sendEmail'>
  render: typeof renderLicense
}
export function deliveryService(p = paths(), overrides: Partial<Adapters> = {}) {
  const store = new DraftStore(p)
  const options = { dataDirectory: p.dataDir }
  const drive = overrides.drive ?? new GoogleDrive(driveOAuth(p))
  const render = overrides.render ?? renderLicense
  const mail = overrides.mail ?? (() => gmail(environment(p)))

  function preflight(input: DeliveryIdentity) {
    assertDeliveryEligible(validateIdentity(input), options)
    return { eligible: true, emailSubmitted: false }
  }
  function planDelivery(input: Order, producer = readProducer(p)) {
    const order = validateOrder(input, producer.currency)
    const eligibility = preflight(order)
    const beat = lookupBeat(readCatalog(p.catalogPath).beats, order.beatName)
    const tier = LICENSE_TIERS[order.licenseType]
    return { ...eligibility, order, catalogMatch: !!beat, folderKnown: !!beat?.folderId,
      requiredAssets: tier.requiredAssets, currency: producer.currency, subject: tier.formatSubject(order.beatName, producer) }
  }
  async function prepareDelivery(input: PrepareInput) {
    const producer = readProducer(p)
    const { order, requiredAssets } = planDelivery(input, producer)
    for (const kind of assetKinds) {
      if (input[kind] !== undefined && !requiredAssets.includes(kind)) invalid('Asset excluded by license.')
    }
    const missing = requiredAssets.filter(kind => input[kind] === undefined)
    const remote = missing.length ? await (overrides.beats ?? new BeatStars(p)).acquire(order.beatName, missing) : {}
    const sources: Partial<Record<AssetKind,string>> = {}
    for (const kind of requiredAssets) sources[kind] = input[kind] ?? remote[kind]
    const effectiveDate = formatLicenseDate()
    const invoiceNumber = `PREVIEW-${LICENSE_TIERS[order.licenseType].invoicePrefix}-${randomBytes(6).toString('hex')}`
    return store.create(order, sources, effectiveDate, invoiceNumber, producer,
      input.licensePdf ?? (() => render({ ...order, effectiveDate, invoiceNumber }, p.templatesDir, p.fontPath, producer.currency)))
  }
  async function sendApprovedDelivery(draftId: string, { dryRun = false } = {}) {
    const d = await store.load(draftId)
    if (!store.approval(d)) fail('APPROVAL_REQUIRED', 'Approve this exact draft before sending.')
    if (store.sent(draftId)) fail('ALREADY_DELIVERED', 'Draft already sent.')
    const { order } = d
    const producer = store.producer(d)
    if (dryRun) return { ...planDelivery(order, producer), draftId, approved: true, dryRun }
    return withDeliveryGuard(order, async attempt => {
      const smtp = mail()
      await store.verifyApproved(d)
      const invoiceNumber = reserveNextInvoiceNumber(p.dataDir, order.licenseType)
      if (d.templateHash !== null && store.templateHash(order) !== d.templateHash) fail('APPROVAL_STALE', 'Template changed.')
      const pdf = d.templateHash === null ? store.approvedPdf(d) :
        await render({ ...order, invoiceNumber, effectiveDate: d.effectiveDate }, p.templatesDir, p.fontPath, producer.currency)
      validateHeader('pdf', pdf)
      await store.verifyApproved(d)
      const { files, links } = await stageFiles(d, store, drive, p.catalogPath, producer)
      const email = renderEmail({ ...order, ...links, invoiceNumber }, producer)
      // Sharing and SMTP are separate effects. Recheck after each asynchronous boundary.
      for (const file of files) {
        await store.verifyApproved(d)
        await drive.publishPublicRead(file.id)
      }
      await store.verifyApproved(d)
      const messageId = attempt.messageId
      attempt.markSending()
      const receipt = await smtp.sendEmail({ ...email, to: order.customerEmail, pdf, invoiceNumber, messageId })
      attempt.markSent(receipt, invoiceNumber)
      return recordAcceptance(d, invoiceNumber, messageId, links.wavLink, producer.currency)
    }, options)
  }
  // The guard has persisted SMTP acceptance. A local repair must never cause a resend.
  function recordAcceptance({ order, draftId }: Draft, invoiceNumber: string, messageId: string, driveLink: string, currency: Currency) {
    let warning: 'HISTORY_REPAIR_REQUIRED' | undefined
    try { store.markSent(draftId, invoiceNumber, messageId) } catch { warning = 'HISTORY_REPAIR_REQUIRED' }
    try {
      const { customMessage, ...details } = order
      appendDeliveryHistory(p.dataDir, { ...details, currency, invoiceNumber, messageId,
        driveLink, timestamp: new Date().toISOString() })
    } catch { warning = 'HISTORY_REPAIR_REQUIRED' }
    return { draftId, emailSubmitted: true, invoiceNumber, messageId, warning }
  }
  async function status(draftId: string) {
    let d: Draft
    let stale = false
    try { d = await store.load(draftId) }
    catch (error) {
      if (!(error instanceof BeatSendError) || error.code !== 'APPROVAL_STALE') throw error
      d = store.snapshot(draftId)
      stale = true
    }
    const receipt = readLedger(p.dataDir).receipts.find(r => r.sourceOrderId.trim() === d.order.sourceOrderId)
    const sent = store.sent(draftId)
    return { draftId, approvalDigest: d.approvalDigest, approved: !stale && store.approval(d), stale, sent,
      orderStatus: receipt?.status, invoiceNumber: receipt?.invoiceNumber, messageId: receipt?.messageId }
  }
  return { preflight, planDelivery, prepareDelivery, approveDelivery: store.approveDelivery.bind(store), sendApprovedDelivery, status }
}

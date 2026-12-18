import type { Currency } from '../config/producer'
import type { LICENSE_TIERS } from '../config/licenses'
import type { AssetKind } from '../config/assets'
export type LicenseType = keyof typeof LICENSE_TIERS
export type { AssetKind }
export interface DeliveryIdentity {
  sourceOrderId: string
  customerEmail: string
  beatName: string
  licenseType: LicenseType
}
export interface Order extends DeliveryIdentity {
  customerName: string
  price: number
  customMessage?: string
}
export type PrepareInput = Order & Partial<Record<AssetKind,string>> & { licensePdf?: string }
export interface LicenseData extends Order { invoiceNumber: string; effectiveDate: string }
export interface Asset { kind: AssetKind; sha256: string; bytes: number }
export interface SmtpReceipt {
  messageId: string
  response: string
  accepted: string[]
  rejected: string[]
}
export interface Mail {
  to: string
  messageId: string
  subject: string
  text: string
  html: string
  pdf: Buffer
  invoiceNumber: string
}
export interface HistoryEntry extends Order {
  currency: Currency
  messageId: string
  invoiceNumber: string
  driveLink: string
  timestamp: string
}

import type { Producer } from './producer'
import { invalid } from '../domain/errors'
import type { AssetKind, LicenseType } from '../domain/types'
import { production } from './assets'

interface Tier {
  invoicePrefix: string
  displayName: string
  requiredAssets: readonly AssetKind[]
  labels?: Partial<Record<AssetKind,string>>
  contractLayout: 'title' | 'full'
}
function tier(type: string, spec: Tier) {
  return {
    ...spec, docxTemplate: `${type}_LICENSE.docx`,
    formatSubject: (beat: string, producer: Producer) =>
      `${production(beat, producer)} | ${producer.language === 'ko' ? '비트' : 'Beat files'}`,
    formatContractTitle: (beat: string, customer: string, producer: Producer) => spec.contractLayout === 'full'
      ? `${producer.name}: ${spec.displayName}`
      : `${producer.name} – "${beat}" ${type} LICENSE CONTRACT | ${customer}`,
  }
}
const definitions = {
  WAV: {
    invoicePrefix: 'WV', displayName: 'WAV', contractLayout: 'title',
    requiredAssets: ['wav'],
  },
  TRACKOUT: {
    invoicePrefix: 'TR', displayName: 'TRACKOUT', contractLayout: 'title',
    requiredAssets: ['wav', 'stems'],
  },
  UNLIMITED: {
    invoicePrefix: 'UL', displayName: 'UNLIMITED LEASE', contractLayout: 'full',
    requiredAssets: ['wav', 'stems'], labels: { stems: 'TRACKSTEMS' },
  },
} satisfies Record<string,Tier>

export const LICENSE_TIERS = Object.fromEntries(
  Object.entries(definitions).map(([name, spec]) => [name, tier(name, spec)])
) as Record<keyof typeof definitions, ReturnType<typeof tier>>

export function isLicense(value: unknown): value is LicenseType {
  return typeof value === 'string' && Object.hasOwn(LICENSE_TIERS, value)
}
export function parseLicenseType(value: unknown): LicenseType {
  return isLicense(value) ? value : invalid(`Expected ${Object.keys(LICENSE_TIERS).join(' | ')}.`)
}

import type { Producer } from './producer'

export const ASSETS = {
  wav: { local: 'beat.wav', suffix: '.wav', mime: 'audio/wav', label: 'WAV' },
  stems: { local: 'stems.zip', suffix: ' STEMS.zip', mime: 'application/zip', label: 'STEMS' },
} as const
export type AssetKind = keyof typeof ASSETS
export const assetKinds = Object.keys(ASSETS) as AssetKind[]
export const localAssets = Object.fromEntries(assetKinds.map(k => [k, ASSETS[k].local])) as Record<AssetKind,string>
export const production = (beat: string, producer: Producer) => `${beat} (Prod. ${producer.name})`
export const formatAssetFilename = (beat: string, kind: AssetKind, producer: Producer) => production(beat, producer) + ASSETS[kind].suffix

import type { Producer } from '../config/producer'
import { driveLink, type GoogleDrive } from '../adapters/google-drive'
import { ASSETS, formatAssetFilename } from '../config/assets'
import { LICENSE_TIERS } from '../config/licenses'
import { resolveFolder } from '../domain/catalog'
import { fail } from '../domain/errors'
import type { AssetKind } from '../domain/types'
import type { Draft, DraftStore } from './draft-store'

export type DeliveryDrive = Pick<GoogleDrive, 'ensureBeatFolder' | 'findFileByName' | 'uploadFile' | 'publishPublicRead'>

// Staging never grants permissions. Check every file against the reviewed draft first.
export async function stageFiles(d: Draft, store: DraftStore, drive: DeliveryDrive, catalogPath: string, producer: Producer) {
  const { beatName, licenseType } = d.order
  const tier = LICENSE_TIERS[licenseType]
  const folder = await resolveFolder(catalogPath, beatName, name => drive.ensureBeatFolder(name))
  const files = []
  for (const [index, kind] of tier.requiredAssets.entries()) {
    const name = formatAssetFilename(beatName, kind, producer)
    const file = await drive.findFileByName(folder, name) ??
      await drive.uploadFile(folder, name, store.asset(d.draftId, kind), ASSETS[kind].mime)
    if (file.name !== name || file.sha256Checksum !== d.assets[index].sha256)
      fail('ASSET_INVALID', 'Drive file name or checksum differs from the approved asset.')
    files.push({ kind, id: file.id, link: driveLink(file) })
  }
  const links: Partial<Record<AssetKind,string>> = {}
  for (const file of files) links[file.kind] = file.link
  if (!links.wav) fail('ASSET_MISSING', 'WAV link required.')
  return { files, links: { wavLink: links.wav, stemsLink: links.stems } }
}

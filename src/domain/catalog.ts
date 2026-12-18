import { randomUUID } from 'node:crypto'
import { atomicJSON, readJSON } from './storage'
import { validateBeatName, validateId } from './validation'
import { fail } from './errors'

interface Beat { name: string; id?: string; folderId?: string }
export function readCatalog(file: string) {
  try {
    const catalog = readJSON<{ beats: Beat[] }>(file)
    if (Array.isArray(catalog.beats) && catalog.beats.every(b => typeof b.name === 'string' && b.name.trim())) return catalog
  } catch {}
  return fail('RECONCILIATION_REQUIRED', 'Check the local catalog.')
}
export function lookupBeat(beats: Beat[], name: string) {
  const matches = beats.filter(b => b.name.toLowerCase() === name.toLowerCase())
  if (matches.length > 1) fail('ASSET_AMBIGUOUS', 'Multiple matching catalog entries.')
  return matches[0] as Beat | undefined
}

// Called inside the delivery guard. No adapter receives a local catalog path.
export async function resolveFolder(file: string, beatName: string, create: (name: string) => Promise<string>) {
  const name = validateBeatName(beatName)
  const catalog = readCatalog(file)
  const beat = lookupBeat(catalog.beats, name)
  if (beat?.folderId) return validateId(beat.folderId)
  const folderId = validateId(await create(name))
  if (beat) beat.folderId = folderId
  else catalog.beats.push({ name, id: randomUUID(), folderId })
  atomicJSON(file, catalog)
  return folderId
}

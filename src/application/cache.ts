import path from 'node:path'
import { ASSETS } from '../config/assets'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { paths } from '../config/paths'
import { fail, invalid } from '../domain/errors'
import type { AssetKind } from '../domain/types'
import { inspectAsset } from '../domain/validation'

const GiB = 1024 ** 3
const downloads = (dir: string) => path.join(dir, 'downloads')
interface PruneOptions { cacheDir?: string; maxAgeDays?: number; dryRun?: boolean }
export function pruneCache({ cacheDir = paths().cacheDir, maxAgeDays = 30, dryRun = false }: PruneOptions = {}) {
  if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays < 0) invalid('Invalid cache retention.')
  const dir = downloads(cacheDir)
  const result = { dryRun, files: 0, bytes: 0 }
  if (!fs.existsSync(dir)) return result
  if (!fs.lstatSync(dir).isDirectory()) fail('ASSET_INVALID', 'Invalid cache directory.')
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isFile() && /^[a-f0-9]{64}\.(wav|zip)$/.test(e.name))
    .map(e => ({ file: path.join(dir, e.name), stat: fs.lstatSync(path.join(dir, e.name)) }))
    .sort((a,b) => b.stat.mtimeMs - a.stat.mtimeMs)
  let kept = 0
  const cutoff = Date.now() - maxAgeDays * 86400000
  for (const { file, stat } of entries) {
    if (stat.mtimeMs >= cutoff && kept + stat.size <= 8 * GiB) { kept += stat.size; continue }
    result.files++
    result.bytes += stat.size
    if (!dryRun) fs.unlinkSync(file)
  }
  return result
}
export async function cacheDownload(cacheDir: string, kind: AssetKind, body: AsyncIterable<Uint8Array>) {
  const dir = downloads(cacheDir)
  fs.mkdirSync(dir, { mode: 0o700, recursive: true })
  if (!fs.lstatSync(dir).isDirectory()) fail('ASSET_INVALID', 'Invalid cache directory.')
  const tmp = path.join(dir, `.${randomUUID()}.part`)
  let bytes = 0
  const limit = new Transform({ transform(chunk, _, done) {
    bytes += chunk.length
    if (bytes > 2 * GiB) done(new Error('Oversized asset'))
    else done(null, chunk)
  } })
  try {
    await pipeline(body, limit, fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 }))
    const asset = await inspectAsset(tmp, kind)
    const file = path.join(dir, asset.sha256 + path.extname(ASSETS[kind].local))
    // A concurrent download may have published this content already.
    try { fs.linkSync(tmp, file) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' ||
          (await inspectAsset(file, kind)).sha256 !== asset.sha256) throw error
      const now = new Date()
      fs.utimesSync(file, now, now)
    }
    pruneCache({ cacheDir })
    return file
  } catch { return fail('ASSET_INVALID', 'Download incomplete, invalid or over 2 GiB.') }
  finally { fs.rmSync(tmp, { force: true }) }
}

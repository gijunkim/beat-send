import { BeatStarsAuth } from '../auth/beatstars'
import { api, post } from './beatstars-http'
import { assetKinds } from '../config/assets'
import { cacheDownload } from '../application/cache'
import type { Paths } from '../config/paths'
import { fail } from '../domain/errors'
import type { AssetKind } from '../domain/types'
import { validateId, validateSignedUrl } from '../domain/validation'

const studio = api + '/studio/graphql'
const bundleField = { wav: 'mainAudioFile', stems: 'stemsFile' } as const satisfies Record<AssetKind,string>
interface Track { id: string; title: string }
interface Page { content: Track[]; totalElements: number }
interface Bundle { mainAudioFile?: { signedUrl: string }; stemsFile?: { signedUrl: string } }

export class BeatStars {
  private auth: Pick<BeatStarsAuth, 'getAccessToken'>
  constructor(private p: Paths, auth?: Pick<BeatStarsAuth, 'getAccessToken'>, private request = fetch) {
    this.auth = auth ?? new BeatStarsAuth(p, undefined, request)
  }
  private async query<T>(query: string, variables = {}): Promise<T> {
    const result = await post(this.request, studio, JSON.stringify({ query, variables }), await this.auth.getAccessToken())
    if (!result.ok || result.data.errors?.length || !result.data.data) fail('AUTH_REQUIRED', 'Check BeatStars Studio access.')
    return result.data.data
  }
  async getUploadedTracks() {
    const tracks: Track[] = []
    for (let page = 0; ; page++) {
      const result = await this.query<{ member: { inventory: { tracks: Page } } }>(
        'query getUploadedTracks($page:Int,$size:Int){member{inventory{tracks(page:$page,size:$size){content{id title} totalElements}}}}',
        { page, size: 100 })
      const batch = result.member?.inventory?.tracks
      if (!Array.isArray(batch?.content) || !Number.isSafeInteger(batch.totalElements) ||
        (!batch.content.length && batch.totalElements > tracks.length)) fail('ASSET_INVALID', 'Incomplete Studio listing.')
      for (const t of batch.content) {
        if (typeof t.title !== 'string' || (typeof t.id !== 'string' && !Number.isSafeInteger(t.id)))
          fail('ASSET_INVALID', 'Malformed Studio track.')
        tracks.push({ id: validateId(String(t.id)), title: t.title })
      }
      if (tracks.length >= batch.totalElements) return tracks
    }
  }
  async findTrack(name: string) {
    const matches = (await this.getUploadedTracks()).filter(t => t.title.toLowerCase() === name.toLowerCase())
    if (!matches.length) fail('ASSET_MISSING', 'No exact BeatStars track.')
    if (matches.length !== 1) fail('ASSET_AMBIGUOUS', 'Multiple exact BeatStars tracks.')
    return matches[0]
  }
  async getTrackDownloadUrl(trackId: string, kinds: readonly AssetKind[] = assetKinds) {
    const fields = kinds.map(kind => bundleField[kind] + '{signedUrl}').join(' ')
    const result = await this.query<{ track?: { bundle?: Bundle } }>(`{track(id:"${validateId(trackId)}"){bundle{${fields}}}}`)
    const bundle = result.track?.bundle
    const links: Partial<Record<AssetKind,string>> = {}
    for (const kind of kinds) links[kind] = bundle?.[bundleField[kind]]?.signedUrl
    return links
  }
  async acquire(name: string, kinds: readonly AssetKind[]) {
    const links = await this.getTrackDownloadUrl((await this.findTrack(name)).id, kinds)
    const files: Partial<Record<AssetKind,string>> = {}
    for (const kind of kinds) {
      const url = links[kind]
      if (!url) fail('ASSET_MISSING', `BeatStars has no ${kind} asset.`)
      const response = await this.request(validateSignedUrl(url), { redirect: 'error' })
      if (!response.ok || !response.body) fail('ASSET_MISSING', 'Download unavailable.')
      files[kind] = await cacheDownload(this.p.cacheDir, kind, response.body as unknown as AsyncIterable<Uint8Array>)
    }
    return files
  }
}

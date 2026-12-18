import fs from 'node:fs'
import { driveBase } from '../auth/drive-oauth'
import { fail } from '../domain/errors'
import { validateId, validateBeatName } from '../domain/validation'

const driveRootFolder = 'Beat Deliveries'
const folderMime = 'application/vnd.google-apps.folder'
const fields = 'id,name,mimeType,sha256Checksum,resourceKey'
const quoted = (v: string) => "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
const uploadBase = driveBase.replace('/drive/', '/upload/drive/')
interface DriveFile { id: string; name: string; mimeType?: string; sha256Checksum?: string; resourceKey?: string }
interface Permission { type: string; role: string }
const jsonPost = (data: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
function unique(items: DriveFile[]) {
  if (items.length > 1) fail('ASSET_AMBIGUOUS', 'Duplicate names in Drive.')
  return items[0] ?? null
}
export function driveLink(file: DriveFile) {
  return `https://drive.google.com/file/d/${validateId(file.id)}/view` +
    (file.resourceKey ? '?resourcekey=' + encodeURIComponent(file.resourceKey) : '')
}

export class GoogleDrive {
  constructor(private auth: { accessToken(): Promise<string> }, private request = fetch) {}
  private async call(url: string, init: RequestInit = {}) {
    const token = await this.auth.accessToken()
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    const response = await this.request(url, { ...init, redirect: 'error', headers })
    if (!response.ok) fail([401,403].includes(response.status) ? 'AUTH_REQUIRED' : 'AUTH_TEMPORARILY_UNAVAILABLE',
      `Drive request failed (HTTP ${response.status}).`)
    return response
  }
  private async pages<T>(endpoint: string, key: string, query: Record<string,string>) {
    const items: T[] = []
    const params = new URLSearchParams(query)
    const seen = new Set<string>()
    while (true) {
      const response = await this.call(`${driveBase}/${endpoint}?${params}`)
      const data = await response.json()
      if (!Array.isArray(data[key]) || data.incompleteSearch || seen.has(data.nextPageToken))
        fail('ASSET_INVALID', 'Incomplete Drive listing.')
      items.push(...data[key])
      if (!data.nextPageToken) return items
      seen.add(data.nextPageToken)
      params.set('pageToken', data.nextPageToken)
    }
  }
  listFolderFiles(parent: string, name?: string, foldersOnly = false) {
    const clauses = [`${quoted(validateId(parent))} in parents`, 'trashed = false']
    if (name !== undefined) clauses.push('name = ' + quoted(name))
    if (foldersOnly) clauses.push('mimeType = ' + quoted(folderMime))
    return this.pages<DriveFile>('files', 'files', {
      q: clauses.join(' and '), fields: `nextPageToken,incompleteSearch,files(${fields})`, pageSize: '1000',
    })
  }
  async findFolder(name: string, parent = 'root') { return unique(await this.listFolderFiles(parent, name, true)) }
  async findFileByName(parent: string, name: string) { return unique(await this.listFolderFiles(parent, name)) }

  private async folder(name: string, parent: string) {
    const found = await this.findFolder(name, parent)
    if (found) return validateId(found.id)
    const created = await this.call(driveBase + '/files?fields=id', jsonPost({ name, mimeType: folderMime, parents: [parent] }))
    return validateId((await created.json()).id)
  }
  async ensureBeatFolder(beatName: string) {
    return this.folder(validateBeatName(beatName), await this.folder(driveRootFolder, 'root'))
  }
  async uploadFile(parent: string, name: string, file: string, mimeType: string): Promise<DriveFile> {
    const length = String(fs.statSync(file).size)
    const start = jsonPost({ name, parents: [validateId(parent)], mimeType })
    const response = await this.call(`${uploadBase}/files?uploadType=resumable&fields=${fields}`, {
      ...start, headers: { ...start.headers, 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': length },
    })
    const location = response.headers.get('location')
    if (!location || !location.startsWith(uploadBase + '/files?')) fail('ASSET_INVALID', 'Unexpected Drive upload endpoint.')
    const stream = fs.createReadStream(file)
    try {
      const init: RequestInit & { duplex: 'half' } = {
        method: 'PUT', headers: { 'Content-Type': mimeType, 'Content-Length': length },
        body: stream as unknown as BodyInit, duplex: 'half',
      }
      return await (await this.call(location, init)).json()
    } finally { stream.destroy() }
  }
  async publishPublicRead(fileId: string) {
    const endpoint = `files/${validateId(fileId)}/permissions`
    try {
      const permissions = await this.pages<Permission>(endpoint, 'permissions', { fields: 'nextPageToken,permissions(type,role)' })
      const existing = permissions.find(p => p.type === 'anyone')
      if (existing?.role === 'reader') return
      if (existing) throw new Error()
      const permission = { type: 'anyone', role: 'reader' }
      const result = await this.call(`${driveBase}/${endpoint}?fields=type,role`, jsonPost({ ...permission, allowFileDiscovery: false }))
      const saved = await result.json()
      if (saved.type !== permission.type || saved.role !== permission.role) throw new Error()
    } catch { fail('DRIVE_PERMISSION_FAILED', 'Drive public reader access could not be verified.') }
  }
}

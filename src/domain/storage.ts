import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export function writePrivate(target: string, data: string | Buffer) {
  const fd = fs.openSync(target, 'wx', 0o600)
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export function atomicJSON(target: string, value: unknown) {
  const tmp = path.join(path.dirname(target), `.${randomUUID()}.tmp`)
  try {
    writePrivate(tmp, json(value))
    fs.renameSync(tmp, target)
    const dir = fs.openSync(path.dirname(target), 'r')
    try { fs.fsyncSync(dir) } finally { fs.closeSync(dir) }
  } finally { fs.rmSync(tmp, { force: true }) }
}
export function readJSON<T>(file: string): T { return JSON.parse(fs.readFileSync(file, 'utf8')) }

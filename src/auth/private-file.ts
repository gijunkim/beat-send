import fs from 'node:fs'
import { fail } from '../domain/errors'

// Only absence permits a fallback. Check the opened file, not an earlier path lookup.
export function readPrivateFile(file: string): Buffer | undefined {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    try {
      const stat = fs.fstatSync(fd)
      if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600)
        throw new Error()
      return fs.readFileSync(fd)
    } finally { fs.closeSync(fd) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    return fail('AUTH_REQUIRED', 'Check credential file ownership, regular file type and mode 0600.')
  }
}

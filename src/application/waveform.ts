import fs from 'node:fs'

// Sample a bounded window per bar. Fall back to the browser's player for
// compressed WAVs and containers with unfamiliar chunk layouts.
export function waveform(file: string) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const size = fs.fstatSync(fd).size
    const chunk = Buffer.alloc(4096)
    let format = 0, width = 0, stride = 0
    for (let pos = 12, count = 0; pos + 8 <= size && count < 128; count++) {
      const read = fs.readSync(fd, chunk, 0, 32, pos)
      if (read < 8) break
      const type = chunk.toString('ascii', 0, 4)
      const length = chunk.readUInt32LE(4)
      pos += 8
      if (type === 'fmt ' && length >= 16 && read >= 24) {
        format = chunk.readUInt16LE(8)
        width = chunk.readUInt16LE(22) / 8
        stride = chunk.readUInt16LE(20)
      }
      if (type === 'data') {
        if (!((format === 1 && [2,3,4].includes(width)) || (format === 3 && width === 4)) || stride < width) break
        const frames = Math.floor(Math.min(length, size - pos) / stride)
        if (frames < 144) break
        const bars = Array.from({ length:144 }, (_, i) => {
          const start = pos + Math.floor(frames * i / 144) * stride
          const bytes = fs.readSync(fd, chunk, 0, Math.min(chunk.length, Math.floor(frames / 144) * stride), start)
          let peak = 0
          for (let j = 0; j + width <= bytes; j += width) {
            const sample = format === 3 ? chunk.readFloatLE(j) : chunk.readIntLE(j,width)
            if (Number.isFinite(sample)) peak = Math.max(peak, Math.abs(sample))
          }
          return peak
        })
        const max = Math.max(...bars) || 1
        return bars.map(x => Math.round(100 * Math.sqrt(x / max)))
      }
      pos += length + length % 2
    }
    return []
  } finally { fs.closeSync(fd) }
}

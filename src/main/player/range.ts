// HTTP Range sarlavhasini tahlil qilish (oqim-media protokoli uchun). Electron'ga bog'liq emas.

export type RangeResult = { kind: 'full' } | { kind: 'partial'; start: number; end: number } | { kind: 'invalid' }

/** "bytes=0-99", "bytes=100-", "bytes=-500" -> [start, end] (end kiritilgan). Bitta oraliq qo'llab-quvvatlanadi. */
export function parseRange(header: string | null | undefined, size: number): RangeResult {
  if (!header) return { kind: 'full' }
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim().split(',')[0].trim())
  if (!m || (m[1] === '' && m[2] === '')) return { kind: 'full' }
  if (size <= 0) return { kind: 'invalid' }
  let start: number
  let end: number
  if (m[1] === '') {
    const n = Number(m[2])
    if (n <= 0) return { kind: 'invalid' }
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (!Number.isFinite(start) || start >= size || end < start) return { kind: 'invalid' }
  return { kind: 'partial', start, end }
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac'
}

export function mimeOf(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path)
  return (m && MIME[m[1].toLowerCase()]) || 'application/octet-stream'
}

import { ErrorCode } from '../../shared/errors'
import type { YtFormat } from '../../shared/ytdlp'

const SEP = /\s[│|]\s/
const UNITS: Record<string, number> = { B: 1, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }

/** "12.3MiB" → bayt. */
export function parseSize(num: string, unit: string): number | null {
  const n = Number(num)
  const u = UNITS[unit.toUpperCase()]
  return Number.isFinite(n) && u ? Math.round(n * u) : null
}

/**
 * `yt-dlp -F` jadvali. Ustun ajratgich `│` yoki `|` (kodlashga bog'liq). Storyboard (mhtml/images) tashlab ketiladi.
 * Format: `ID EXT RESOLUTION FPS CH │ FILESIZE TBR PROTO │ VCODEC VBR ACODEC ABR ASR MORE INFO`.
 */
export function parseFormats(text: string): YtFormat[] {
  const lines = text.split(/\r?\n/)
  const hi = lines.findIndex((l) => /^ID\s+EXT\s/.test(l))
  if (hi < 0) return []
  const header = lines[hi]
  const hParts = header.split(SEP)
  // "MORE INFO" ustunining o'ng bo'lak ichidagi o'rni (qatorlar bir xil kenglikda chiqariladi)
  // (sarlavhada bo'lmasa -1: yt-dlp bo'sh ustunlarni chiqarmaydi)
  const moreAt = hParts.length >= 3 ? hParts[2].indexOf('MORE INFO') : -1
  const out: YtFormat[] = []
  for (const line of lines.slice(hi + 1)) {
    if (!line.trim() || /^[-─\s]+$/.test(line)) continue
    const parts = line.split(SEP)
    if (parts.length < 2) continue
    const left = parts[0].trim()
    const mid = parts[1] ?? ''
    const right = parts[2] ?? ''
    const lm = /^(\S+)\s+(\S+)\s*(.*)$/.exec(left)
    if (!lm) continue
    const [, id, ext, rest] = lm
    if (ext === 'mhtml' || /^images\b/.test(right.trim())) continue
    const res = /^(audio only|\d+x\d+|unknown)\b\s*(\d+)?/.exec(rest)
    const wh = res ? /^(\d+)x(\d+)$/.exec(res[1]) : null
    const r = right.trim()
    const audioOnly = res?.[1] === 'audio only' || /^audio only\b/.test(r)
    const videoOnly = /\bvideo only\b/.test(r)
    const v0 = audioOnly ? null : ((r.split(/\s+/)[0] ?? '') || null)
    const vcodec = v0 === 'unknown' ? null : v0
    let acodec: string | null = null
    if (!videoOnly) {
      const toks = (audioOnly ? r.replace(/^audio only\s*/, '') : r).split(/\s+/)
      acodec =
        toks.find((x, i) => (audioOnly || i > 0) && /^(mp4a[\w.]*|aac|opus|vorbis|mp3|flac|ec-3|ac-3|eac3|ac3|alac|wma\w*|pcm\w*)$/i.test(x)) ??
        null
    }
    const sz = /([≈~])?\s*([\d.]+)\s*(KiB|MiB|GiB|TiB|KB|MB|GB|TB|B)\b/.exec(mid)
    const note = moreAt >= 0 ? right.slice(moreAt).trim() : ''
    const height = wh ? Number(wh[2]) : (/\b(\d{3,4})p\b/.exec(note)?.[1] ? Number(/\b(\d{3,4})p\b/.exec(note)![1]) : null)
    out.push({
      id,
      ext,
      height: audioOnly ? null : height,
      resolution: wh ? `${wh[1]}x${wh[2]}` : null,
      fps: res?.[2] && !audioOnly ? Number(res[2]) : null,
      vcodec,
      acodec,
      videoOnly,
      audioOnly,
      bytes: sz ? parseSize(sz[2], sz[3]) : null,
      approx: !!sz?.[1],
      note
    })
  }
  return out
}

export interface DownloadLine {
  percent: number
  /** Jami (yoki taxminiy) hajm, bayt */
  total: number | null
  /** bayt/soniya; `Unknown` bo'lsa null */
  speed: number | null
}

/** `[download]  12.3% of 240.00MiB at 3.2MiB/s ETA 00:10` (taxminiy: `of ~240.00MiB`). */
export function parseProgress(line: string): DownloadLine | null {
  const m = /^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([\d.]+)\s*([KMGT]?i?B)(?:\s+at\s+(?:([\d.]+)\s*([KMGT]?i?B)\/s|Unknown B\/s|N\/A))?/i.exec(line.trim())
  if (!m) return null
  return {
    percent: Math.max(0, Math.min(100, Number(m[1]))),
    total: parseSize(m[2], m[3]),
    speed: m[4] && m[5] ? parseSize(m[4], m[5]) : null
  }
}

/** `[download] Downloading item 3 of 10` */
export function parsePlaylistItem(line: string): { index: number; of: number } | null {
  const m = /^\[download\]\s+Downloading (?:item|video) (\d+) of (\d+)/i.exec(line.trim())
  return m ? { index: Number(m[1]), of: Number(m[2]) } : null
}

/** Xom chiqishning oxirgi `n` ta bo'sh bo'lmagan qatori. */
export function lastLines(text: string, n = 5): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .slice(-n)
    .join('\n')
}

export interface MappedError {
  code: ErrorCode
  detail: string
}

/** yt-dlp xatosini ilova kodiga o'tkazadi. Qolgani — `YTDLP_FAIL` + oxirgi 5 qator. */
export function mapYtdlpError(text: string): MappedError {
  const detail = lastLines(text, 5)
  if (/DRM[ -]protected|protected by DRM|\bDRM\b.*(protect|encrypt)/i.test(text)) return { code: ErrorCode.DRM_PROTECTED, detail }
  if (/HTTP Error 429\b|Too Many Requests/i.test(text)) return { code: ErrorCode.HTTP_429, detail }
  if (/Unsupported URL/i.test(text)) return { code: ErrorCode.SITE_UNSUPPORTED, detail }
  if (
    /Sign in to confirm|login required|log in to (?:view|watch|access)|please (?:sign|log) in|HTTP Error 40[13]\b|\b40[13]\b[^\n]*(Forbidden|Unauthorized)/i.test(
      text
    )
  )
    return { code: ErrorCode.LOGIN_REQUIRED, detail }
  return { code: ErrorCode.YTDLP_FAIL, detail }
}

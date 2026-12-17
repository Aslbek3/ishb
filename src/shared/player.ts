// Ichki pleyerning sof mantiqi (DOM va Electron'siz): vaqt formati, subtitrlar, klaviatura, davom ettirish qoidasi.
// Testlar: test/unit/player.test.mjs

export const PLAYER_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const
export const NATIVE_EXTS = ['mp4', 'webm', 'm4v', 'mov', 'ogv', 'mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac', 'aac']
export const MEDIA_EXTS = [...NATIVE_EXTS, 'mkv', 'avi', 'flv', 'ts', 'm2ts', 'mts', 'wmv', 'mpg', 'mpeg', '3gp', 'wma', 'asf']
export const SUB_EXTS = ['srt', 'vtt', 'ass', 'ssa']
/** Oxiriga shuncha soniya qolgan bo'lsa, davom ettirish o'rniga boshidan boshlanadi. */
export const RESUME_TAIL_SEC = 10
/** Boshidagi shuncha soniya "to'xtagan joy" hisoblanmaydi. */
export const RESUME_HEAD_SEC = 5

export interface PlayerPrefs {
  volume: number
  muted: boolean
  rate: number
  autoNext: boolean
}
export const DEFAULT_PLAYER_PREFS: PlayerPrefs = { volume: 1, muted: false, rate: 1, autoNext: true }

export interface SavedPos {
  t: number
  d: number
}
export interface PlaylistItem {
  id: string
  title: string
  name: string
}
export interface MediaInfo {
  ok: boolean
  key: string
  name: string
  kind: 'history' | 'file'
  /** Brauzer to'g'ridan-to'g'ri o'ynata oladigan kengaytma */
  native: boolean
  /** ffmpeg ishlaydi (remux/transcode mumkin) */
  ffmpeg: boolean
  resume: SavedPos | null
}
export type PrepareResult =
  | { ok: true; key: string }
  | { ok: false; reason: 'NO_FFMPEG' | 'NO_ENCODER' | 'FAILED' | 'CANCELLED' | 'NOT_FOUND' }
export interface SubsResult {
  name: string
  vtt: string
}
export interface PrepProgress {
  key: string
  /** 0..1, noma'lum bo'lsa -1 */
  pct: number
}

/** Preload orqali renderer'ga beriladigan pleyer API'si (window.oqim.player). */
export interface PlayerApi {
  playlist(): Promise<PlaylistItem[]>
  info(key: string): Promise<MediaInfo | null>
  pick(): Promise<{ key: string; name: string } | null>
  /** Sudrab tashlangan fayl (webUtils orqali yo'li olinadi) uchun ruxsat tokeni */
  grant(path: string): Promise<{ key: string; name: string } | null>
  pathFor(file: unknown): string
  subsAuto(key: string): Promise<SubsResult | null>
  subsPick(): Promise<SubsResult | null>
  prepare(key: string, mode: 'copy' | 'transcode'): Promise<PrepareResult>
  cancelPrepare(): void
  saveFrame(dataUrl: string, baseName: string, ask: boolean): Promise<string | null>
  prefsGet(): Promise<PlayerPrefs>
  prefsSet(patch: Partial<PlayerPrefs>): void
  posSet(key: string, t: number, d: number): void
  setFullscreen(on: boolean): void
  external(key: string): Promise<boolean>
  folder(key: string): Promise<boolean>
  onPrep(cb: (p: PrepProgress) => void): () => void
  onFullscreenExit(cb: () => void): () => void
}

export function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name)
  return m ? m[1].toLowerCase() : ''
}
export const isNativeName = (name: string): boolean => NATIVE_EXTS.includes(extOf(name))
export const isMediaName = (name: string): boolean => MEDIA_EXTS.includes(extOf(name))
export const isSubName = (name: string): boolean => SUB_EXTS.includes(extOf(name))
export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** 75 -> "1:15", 3725 -> "1:02:05" */
export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const t = Math.floor(sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Saqlangan joydan davom ettirish: boshida/oxirida bo'lsa 0 (boshidan). */
export function resumePosition(saved: SavedPos | null | undefined, duration: number): number {
  if (!saved || !Number.isFinite(duration) || duration <= 0) return 0
  const t = saved.t
  if (!Number.isFinite(t) || t < RESUME_HEAD_SEC) return 0
  if (duration - t <= RESUME_TAIL_SEC) return 0
  return Math.min(t, duration)
}

/** 0-9 tugmalari: foiz bo'yicha sakrash (0 — boshi, 5 — o'rtasi). */
export function seekByDigit(digit: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return (clamp(digit, 0, 9) / 10) * duration
}

/** Tezlikni ro'yxat bo'yicha bir qadam o'zgartiradi (chegarada qoladi). */
export function stepRate(cur: number, dir: 1 | -1): number {
  const i = PLAYER_RATES.findIndex((r) => Math.abs(r - cur) < 1e-6)
  if (i < 0) {
    const near = dir > 0 ? PLAYER_RATES.find((r) => r > cur) : [...PLAYER_RATES].reverse().find((r) => r < cur)
    return near ?? (dir > 0 ? PLAYER_RATES[PLAYER_RATES.length - 1] : PLAYER_RATES[0])
  }
  return PLAYER_RATES[clamp(i + dir, 0, PLAYER_RATES.length - 1)]
}

/** Ro'yxatda qo'shni element indeksi; chegaradan chiqsa -1 (aylanmaydi). */
export function neighborIndex(len: number, idx: number, dir: 1 | -1): number {
  if (idx < 0 || len <= 0) return -1
  const n = idx + dir
  return n >= 0 && n < len ? n : -1
}

export type PlayerAction =
  | { type: 'toggle' }
  | { type: 'seek'; delta: number }
  | { type: 'volume'; delta: number }
  | { type: 'mute' }
  | { type: 'fullscreen' }
  | { type: 'exitFullscreen' }
  | { type: 'rate'; dir: 1 | -1 }
  | { type: 'jump'; digit: number }
  | { type: 'captions' }
  | { type: 'next' }
  | { type: 'prev' }

export interface KeyLike {
  key: string
  shiftKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

/** Klavishani amalga aylantiradi. Ctrl/Alt/Meta bilan bosilganlar (Ctrl+T, Ctrl+W...) tegilmaydi. */
export function keyAction(e: KeyLike): PlayerAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null
  const k = e.key
  switch (k) {
    case ' ':
    case 'k':
    case 'K':
      return { type: 'toggle' }
    case 'ArrowLeft':
      return { type: 'seek', delta: e.shiftKey ? -10 : -5 }
    case 'ArrowRight':
      return { type: 'seek', delta: e.shiftKey ? 10 : 5 }
    case 'j':
    case 'J':
      return { type: 'seek', delta: -10 }
    case 'l':
    case 'L':
      return { type: 'seek', delta: 10 }
    case 'ArrowUp':
      return { type: 'volume', delta: 0.05 }
    case 'ArrowDown':
      return { type: 'volume', delta: -0.05 }
    case 'm':
    case 'M':
      return { type: 'mute' }
    case 'f':
    case 'F':
      return { type: 'fullscreen' }
    case 'Escape':
      return { type: 'exitFullscreen' }
    case '>':
      return { type: 'rate', dir: 1 }
    case '<':
      return { type: 'rate', dir: -1 }
    case 'c':
    case 'C':
      return { type: 'captions' }
    case 'n':
    case 'N':
      return { type: 'next' }
    case 'p':
    case 'P':
      return { type: 'prev' }
    default:
      if (/^[0-9]$/.test(k)) return { type: 'jump', digit: Number(k) }
      return null
  }
}

// ---------- subtitrlar ----------

export interface Cue {
  start: number
  end: number
  text: string
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0')

/** "1:02:03,5" / "01:02:03.500" -> "01:02:03.500" */
function vttStamp(h: string, m: string, s: string, ms: string): string {
  return `${pad(Number(h), 2)}:${m}:${s}.${ms.padEnd(3, '0').slice(0, 3)}`
}

const norm = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

/** SubRip (.srt) -> WebVTT */
export function srtToVtt(srt: string): string {
  const body = norm(srt)
    .split('\n')
    .map((line) =>
      line.includes('-->')
        ? line.replace(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/g, (_m, h: string, m: string, s: string, ms: string) => vttStamp(h, m, s, ms))
        : line
    )
    .join('\n')
    .trim()
  return `WEBVTT\n\n${body}\n`
}

/** ASS/SSA -> WebVTT (faqat Dialogue matnlari va vaqtlari; uslublar tashlanadi) */
export function assToVtt(ass: string): string {
  const lines = norm(ass).split('\n')
  let fmt: string[] = []
  const out: { start: number; end: number; text: string }[] = []
  const stamp = (s: string): number | null => {
    const m = /^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/.exec(s.trim())
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(2, '0').slice(0, 3)) / (m[4].length >= 3 ? 1000 : 100) : null
  }
  for (const line of lines) {
    if (/^Format:/i.test(line) && fmt.length === 0) fmt = line.slice(7).split(',').map((x) => x.trim().toLowerCase())
    else if (/^Dialogue:/i.test(line)) {
      const si = fmt.indexOf('start')
      const ei = fmt.indexOf('end')
      const ti = fmt.indexOf('text')
      const cols = fmt.length > 0 && si >= 0 && ei >= 0 && ti >= 0 ? fmt.length : 10
      const [s, e, t] = fmt.length > 0 && si >= 0 ? [si, ei, ti] : [1, 2, 9]
      const parts = line.slice(9).split(',')
      if (parts.length < cols) continue
      const text = parts
        .slice(t)
        .join(',')
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\[Nn]/g, '\n')
        .replace(/\\h/g, ' ')
        .trim()
      const start = stamp(parts[s])
      const end = stamp(parts[e])
      if (start === null || end === null || !text) continue
      out.push({ start, end, text })
    }
  }
  out.sort((a, b) => a.start - b.start)
  const f = (sec: number): string => {
    const t = Math.round(sec * 1000)
    return `${pad(Math.floor(t / 3600000), 2)}:${pad(Math.floor((t % 3600000) / 60000), 2)}:${pad(Math.floor((t % 60000) / 1000), 2)}.${pad(t % 1000, 3)}`
  }
  return `WEBVTT\n\n${out.map((c, i) => `${i + 1}\n${f(c.start)} --> ${f(c.end)}\n${c.text}`).join('\n\n')}\n`
}

/** Fayl nomiga qarab .srt/.ass/.vtt matnini WebVTT'ga aylantiradi. */
export function subtitleToVtt(fileName: string, text: string): string {
  const ext = extOf(fileName)
  const t = norm(text)
  if (ext === 'ass' || ext === 'ssa') return assToVtt(t)
  if (ext === 'vtt' || /^WEBVTT/.test(t.trim())) return t.trim().startsWith('WEBVTT') ? t : `WEBVTT\n\n${t}`
  return srtToVtt(t)
}

function parseStamp(s: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s.trim())
  if (!m) return null
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000
}

/** WebVTT matnini kuelar ro'yxatiga aylantiradi (teglar olib tashlanadi). */
export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = []
  for (const block of norm(vtt).split(/\n{2,}/)) {
    const lines = block.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0 || /^(NOTE|STYLE|REGION)/.test(lines[0])) continue
    const [a, b] = lines[i].split('-->')
    const start = parseStamp(a)
    const end = parseStamp((b ?? '').trim().split(/\s+/)[0] ?? '')
    if (start === null || end === null) continue
    const text = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\an?\d\}/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim()
    if (text) cues.push({ start, end, text })
  }
  return cues.sort((x, y) => x.start - y.start)
}

/** t vaqtda ko'rinishi kerak bo'lgan matn (bo'lmasa bo'sh qator). */
export function cueTextAt(cues: Cue[], t: number): string {
  let out = ''
  for (const c of cues) {
    if (c.start > t) break
    if (t < c.end) out += (out ? '\n' : '') + c.text
  }
  return out
}

const SUB_ORDER = ['srt', 'vtt', 'ass', 'ssa']

/** Katalogdagi fayllardan videoga mos subtitrni tanlaydi: `<nom>.srt` yoki `<nom>.<til>.srt`. */
export function pickSiblingSubtitle(entries: string[], mediaFile: string): string | null {
  const base = baseName(mediaFile).replace(/\.[^.]+$/, '').toLowerCase()
  const cands = entries.filter((f) => {
    if (!isSubName(f)) return false
    const stem = f.replace(/\.[^.]+$/, '').toLowerCase()
    return stem === base || stem.startsWith(base + '.')
  })
  cands.sort((a, b) => {
    const sa = a.replace(/\.[^.]+$/, '').toLowerCase() === base ? 0 : 1
    const sb = b.replace(/\.[^.]+$/, '').toLowerCase() === base ? 0 : 1
    return sa - sb || SUB_ORDER.indexOf(extOf(a)) - SUB_ORDER.indexOf(extOf(b)) || a.localeCompare(b)
  })
  return cands[0] ?? null
}

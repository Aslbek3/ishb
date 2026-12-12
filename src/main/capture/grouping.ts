/** Ushlash: master/media guruhlash, URL maskalash va muddat (expiry) — sof funksiyalar (electron'siz). */
import type { CaptureEntry, Variant } from '../../shared/capture'

const SECRET_PARAMS = /^(token|sig|signature|e|h|key|hash|auth|expires|exp|hdnea|st|policy|key-pair-id)$/i
const EXPIRY_PARAMS = ['e', 'expires', 'exp']

/** Sarlavhalarsiz, tokenlari maskalangan URL (log uchun): parametr nomlari saqlanadi, qiymatlari yo'q. */
export function maskUrl(raw: string): string {
  try {
    const u = new URL(raw)
    const parts: string[] = []
    for (const [k, v] of u.searchParams) parts.push(`${k}=${SECRET_PARAMS.test(k) ? '***' : v}`)
    return u.origin + u.pathname + (parts.length ? '?' + parts.join('&') : '')
  } catch {
    return raw.slice(0, 200)
  }
}

/** Takrorlarni aniqlash kaliti: token/imzo qiymatlari e'tiborga olinmaydi. */
export function urlKey(raw: string): string {
  try {
    const u = new URL(raw)
    const parts: string[] = []
    for (const [k, v] of u.searchParams) parts.push(SECRET_PARAMS.test(k) ? `${k}=` : `${k}=${v}`)
    parts.sort()
    return u.origin + u.pathname + (parts.length ? '?' + parts.join('&') : '')
  } catch {
    return raw
  }
}

export interface Expiry {
  /** ms epoch */
  expiresAtMs: number
  /** qolgan soniyalar (manfiy bo'lishi mumkin) */
  remainingSec: number
  expired: boolean
  /** muddat tugagan yoki < 120 s qolgan */
  soon: boolean
}

export const EXPIRY_WARN_SEC = 120

/** URL'dagi `e` / `expires` / `exp` (unix soniya; ms ham qabul qilinadi) parametrini o'qiydi. */
export function parseExpiry(url: string, nowMs: number = Date.now()): Expiry | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  for (const name of EXPIRY_PARAMS) {
    const raw = u.searchParams.get(name)
    if (!raw || !/^\d{9,13}$/.test(raw)) continue
    let n = Number(raw)
    if (n > 1e11) n = Math.floor(n / 1000)
    const expiresAtMs = n * 1000
    const remainingSec = Math.floor((expiresAtMs - nowMs) / 1000)
    return { expiresAtMs, remainingSec, expired: remainingSec <= 0, soon: remainingSec < EXPIRY_WARN_SEC }
  }
  return null
}

const Q_SEG = /(^|[_\-.])(\d{3,4})p(?=$|[_\-.])/i

/** Fayl/yo'l nomidagi sifat belgisi (`_720p`, `-480p`, `/1080p/`) -> balandlik; yo'q bo'lsa null. */
export function qualityHeight(url: string): number | null {
  try {
    const path = new URL(url).pathname
    const segs = path.split('/')
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i].replace(/\.[a-z0-9]+$/i, '')
      const m = /^(\d{3,4})p$/i.exec(s) ?? Q_SEG.exec(s)
      if (m) return Number(m[m.length - 1])
    }
  } catch {
    /* noto'g'ri URL */
  }
  return null
}

/**
 * URL'dan sifat belgilarini olib tashlab "ota" (master) nomzodini quradi:
 * `a_720p.m3u8` -> `a.m3u8`, `/720p/index.m3u8` -> `/index.m3u8`. O'zgarmasa null.
 */
export function stripQuality(url: string): string | null {
  try {
    const u = new URL(url)
    const segs = u.pathname.split('/')
    let changed = false
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]
      if (/^\d{3,4}p$/i.test(s)) {
        segs.splice(i, 1)
        i--
        changed = true
        continue
      }
      const dot = s.lastIndexOf('.')
      const stem = dot > 0 ? s.slice(0, dot) : s
      const ext = dot > 0 ? s.slice(dot) : ''
      const ns = stem.replace(/[_\-.]\d{3,4}p(?=$|[_\-.])/gi, '').replace(/^\d{3,4}p[_\-.]/i, '')
      if (ns !== stem && ns) {
        segs[i] = ns + ext
        changed = true
      }
    }
    if (!changed) return null
    u.pathname = segs.join('/')
    return u.href
  } catch {
    return null
  }
}

function hasVariantFor(e: CaptureEntry, url: string): boolean {
  const k = urlKey(url)
  return e.variants.some((v) => urlKey(v.url) === k)
}

export interface Placement {
  target: CaptureEntry
  /** 'master' — haqiqiy master'ga; 'group' — o'xshash yakka media yozuviga */
  via: 'master' | 'group'
  addedVariant: boolean
}

/**
 * Media playlist (#EXTINF) uchun ota yozuvni topadi va unga variant sifatida biriktiradi.
 * Topilmasa null (chaqiruvchi media'ni o'zi alohida yozuv qiladi).
 */
export function placeMedia(entries: CaptureEntry[], mediaUrl: string, headers: Record<string, string>): Placement | null {
  const cand = stripQuality(mediaUrl)
  if (!cand) return null
  const key = urlKey(cand)
  const hls = entries.filter((e) => e.kind === 'hls')
  const master = hls.find((e) => urlKey(e.url) === key)
  const target = master ?? hls.find((e) => e.groupBase === key)
  if (!target) return null
  let added = false
  if (!hasVariantFor(target, mediaUrl)) {
    const v: Variant = { kind: 'video', height: qualityHeight(mediaUrl), width: null, bandwidth: null, codecs: null, url: mediaUrl, headers, lang: null }
    target.variants.push(v)
    target.variants.sort((a, b) => (b.height ?? 0) - (a.height ?? 0))
    added = true
  }
  return { target, via: master ? 'master' : 'group', addedVariant: added }
}

/** Master keyin kelganda: unga tegishli oldingi yakka media yozuvlari (url'i bola ro'yxatida yoki groupBase mos). */
export function absorbableMedia(entries: CaptureEntry[], masterUrl: string, childUrls: string[]): CaptureEntry[] {
  const mk = urlKey(masterUrl)
  const kids = new Set(childUrls.map(urlKey))
  return entries.filter((e) => e.kind === 'hls' && (kids.has(urlKey(e.url)) || e.groupBase === mk))
}

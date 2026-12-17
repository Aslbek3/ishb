/** Ushlash modulining umumiy tiplari (main + preload hook). */

export type CaptureKind = 'file' | 'hls' | 'dash'

export interface Variant {
  kind: 'video' | 'audio'
  /** Video balandligi (px); audio yoki noma'lum bo'lsa null */
  height: number | null
  width: number | null
  bandwidth: number | null
  codecs: string | null
  /** HLS: variant playlist URL; DASH: manifest URL */
  url: string
  /** Yuklashda kerak bo'ladigan sarlavhalar (Cookie, UA, Referer, Origin, Sec-Fetch-*) */
  headers: Record<string, string>
  /** DASH Representation id */
  repId?: string
  lang?: string | null
}

export interface CaptureEntry {
  id: string
  url: string
  method: string
  requestHeaders: Record<string, string>
  contentType: string | null
  contentLength: number | null
  tabId: number
  /** ms epoch */
  time: number
  kind: CaptureKind
  drm: boolean
  variants: Variant[]
  /** Ota playlistga bog'langan .ts/.m4s segmentlar soni */
  segmentCount: number
  /** Sahifa blob: URL'i (MSE/createObjectURL) shu manbadan yaratilgan */
  blobUrl?: string
  /** Yozuv qaysi frame'da (WebFrameMain.frameTreeNodeId); yo'q bo'lsa asosiy frame */
  frameKey?: number
  /** Hook'dan kelgan MSE mime ma'lumotlari */
  mimeHints?: string[]
  /** Davomiylik (soniya): HLS EXTINF yig'indisi / MPD mediaPresentationDuration; hajmni taxmin qilish uchun */
  durationSec?: number | null
  /** Yakka media playlistlar guruhi kaliti (sifat belgisi olib tashlangan URL); master topilmaganda */
  groupBase?: string
}

/** Sifat oynasi (renderer) uchun: sarlavhalar/cookie'siz ko'rinish. */
export interface QualityOption {
  idx: number
  height: number | null
  codecs: string | null
  bandwidth: number | null
  /** Taxminiy hajm (bayt): fayl uchun Content-Length, oqim uchun bandwidth × davomiylik */
  estBytes: number | null
  /** Shu sifatdagi video allaqachon yuklangan yoki yuklanmoqda (takror yuklashni oldini olish) */
  existing?: { taskId: string; status: 'done' | 'live' } | null
}
export interface QualityAudio {
  idx: number
  lang: string | null
  codecs: string | null
}
export interface QualityEntry {
  id: string
  kind: CaptureKind
  host: string
  drm: boolean
  contentLength: number | null
  /** HLS havola muddati (ms epoch; URL'dagi e/expires/exp) yoki null */
  expiresAt: number | null
  options: QualityOption[]
  /** Alohida audio oqimlari (bo'lsa) */
  audios: QualityAudio[]
}
export interface QualityOffer {
  tabId: number
  title: string
  pageUrl: string
  entries: QualityEntry[]
}
/** Renderer -> main: tanlov. Sarlavhalar/cookie main'da entry'dan olinadi. */
export interface QualityStart {
  tabId: number
  entryId: string
  optionIdx: number
  audioIdx: number | null
  /** DRM bo'lsa ham urinib ko'rish (DRM aylanib o'tilmaydi — yuklash DRM_PROTECTED bilan tugashi mumkin) */
  force: boolean
  /** Bir xil video allaqachon bo'lsa ham qayta yuklash (foydalanuvchi "Baribir yuklash" bosdi) */
  allowDuplicate?: boolean
}

/** Renderer -> main: havolani yangilash (playlistni qayta yuklab, taklifni qayta qurish). */
export interface QualityRefresh {
  tabId: number
  entryId: string
}
export type QualityRefreshResult = { ok: true; entry: QualityEntry } | { ok: false; error: string }

/** Sahifaga (overlay) beriladigan, maxfiy sarlavhalarsiz ko'rinish. */
export interface OverlayEntry {
  id: string
  url: string
  kind: CaptureKind
  contentLength: number | null
  drm: boolean
  segments: number
  variants: Pick<Variant, 'kind' | 'height' | 'bandwidth' | 'codecs' | 'lang'>[]
}

/** captureHook.ts -> main (kanal: 'capture:hook'). */
export type HookRecord =
  | { type: 'request'; via: 'xhr' | 'fetch'; url: string; method: string; headers: Record<string, string> }
  | { type: 'media-src'; url: string; sources: string[] }
  | { type: 'blob'; blobUrl: string; sources: string[] }
  | { type: 'mse'; mime: string }
  | { type: 'dom-scan'; pageUrl: string; urls: string[] }

export const HOOK_CHANNEL = 'capture:hook'
export const MEDIA_URL_RE = /\.(mp4|webm|m3u8|mpd|m4s|ts)(?=$|[?#])/i

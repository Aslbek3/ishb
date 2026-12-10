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
}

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

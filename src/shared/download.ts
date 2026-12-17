import type { ErrorCode } from './errors'

export type DownloadSource = 'net' | 'dom' | 'manual' | 'ytdlp'
/** page — ushlanmagan sahifa: to'liq manzil yt-dlp'ga beriladi (source: 'ytdlp') */
export type DownloadKind = 'file' | 'hls' | 'dash' | 'page'
export type DownloadStatus = 'queued' | 'active' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface DownloadQuality {
  height: number | null
  bandwidth: number | null
  /** HLS: tanlangan video variant playlist URL (bo'lmasa asosiy URL) */
  videoUrl?: string
  /** HLS: alohida audio rendition playlist URL */
  audioUrl?: string
  /** DASH Representation id */
  repId?: string
  /** page: yt-dlp format id (null/yo'q — eng yaxshi mp4) */
  formatId?: string | null
  /** page: butun pleylist */
  playlist?: boolean
}

export interface DownloadAddRequest {
  tabId: number
  source: DownloadSource
  url: string
  headers: Record<string, string>
  kind: DownloadKind
  quality: DownloadQuality | null
  title: string
  pageUrl?: string
  contentLength?: number | null
}

export interface DownloadTask extends Required<Omit<DownloadAddRequest, 'pageUrl' | 'contentLength'>> {
  id: string
  pageUrl: string
  contentLength: number | null
  outputPath: string
  status: DownloadStatus
  /** 0..1; null — noma'lum (indikator noaniq) */
  progress: number | null
  bytesDone: number
  totalBytes: number | null
  /** bayt/soniya (oxirgi 3 soniya) */
  speed: number
  errorCode: ErrorCode | null
  errorDetail: string | null
  /** Yuklash jurnali: <userData>/logs/download-<id>.log */
  logFile?: string
  /** Ogohlantirishlar (REMUX_JS_FALLBACK, UNSUPPORTED_CODEC) — xato emas */
  warnings: ErrorCode[]
  /** Sayt cheklov qo'ygani uchun kutish tugaydigan vaqt (ms, epoch); yo'q/null — kutilmayapti */
  waitUntil?: number | null
  createdAt: number
  updatedAt: number
}

export interface DownloadProgressEvent {
  id: string
  status: DownloadStatus
  progress: number | null
  bytesDone: number
  totalBytes: number | null
  speed: number
  errorCode: ErrorCode | null
  outputPath: string
  warnings: ErrorCode[]
  waitUntil?: number | null
}

export interface BinaryProgressEvent {
  name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'
  phase: 'download' | 'extract' | 'verify'
  received: number
  total: number | null
}

export const DOWNLOAD_MAX_ACTIVE = 3
export const DOWNLOAD_CONNECTIONS = 16
/** Bir saytdan (hostname) bir vaqtda faol vazifalar soni */
export const DOWNLOAD_MAX_PER_HOST = 2
/** Saytdan 429 kelgach, shu host uchun yangi vazifalar boshlanmaydigan vaqt (ms) */
export const HOST_COOLDOWN_MS = 60_000

/** blocked — OS siyosati (Application Control) bloklagan; corrupted — fayl bor, lekin buzilgan; missing — fayl yo'q */
export type EngineState = 'ok' | 'blocked' | 'missing' | 'corrupted'
export type EngineMode = 'auto' | 'js' | 'ffmpeg'

/** ffmpeg/ffprobe tekshiruvi natijasi (userData/engine.json). */
export interface EngineInfo {
  /** 'ffmpeg' — odatiy yo'l; 'js' — zaxira (yt-dlp native + mux.js) */
  remuxEngine: 'ffmpeg' | 'js'
  ffmpeg: EngineState
  ffprobe: EngineState
  /** Xato matni (bloklangan bo'lsa OS xabari) */
  detail: string | null
  checkedAt: number
}

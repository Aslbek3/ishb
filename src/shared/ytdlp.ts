/** yt-dlp zaxirasi (ushlanmagan sahifa) uchun umumiy tiplar: main + renderer. */
import type { ErrorCode } from './errors'

/** `yt-dlp -F` jadvalidagi bitta format. */
export interface YtFormat {
  id: string
  ext: string
  /** Video balandligi (px); audio bo'lsa null */
  height: number | null
  /** `1920x1080` ko'rinishida (bo'lmasa null) */
  resolution: string | null
  fps: number | null
  vcodec: string | null
  acodec: string | null
  videoOnly: boolean
  audioOnly: boolean
  /** Hajm (bayt); noma'lum bo'lsa null */
  bytes: number | null
  /** Hajm taxminiy (`~`/`≈`) */
  approx: boolean
  /** "MORE INFO" ustuni (izoh) */
  note: string
}

export interface YtPlaylist {
  title: string | null
  count: number | null
}

export interface YtListing {
  formats: YtFormat[]
  /** Sahifa pleylist bo'lsa yoki pleylistga tegishli bo'lsa */
  playlist: YtPlaylist | null
}

/** Standart variant: "Eng yaxshi mp4". */
export const YT_BEST = 'best-mp4'

/** Format oynasi holati (main → modal renderer). */
export type YtdlpModalState =
  | { phase: 'loading'; tabId: number; pageUrl: string; title: string; host: string }
  | {
      phase: 'ready'
      tabId: number
      pageUrl: string
      title: string
      host: string
      listing: YtListing
      /** ffmpeg ishlaydimi: yo'q bo'lsa video+audio birlashtirib bo'lmaydi (faqat tayyor formatlar) */
      canMerge: boolean
    }
  | { phase: 'error'; tabId: number; pageUrl: string; title: string; host: string; code: ErrorCode; detail: string }

/** Renderer → main: yuklashni boshlash. Cookie/sarlavhalar main'da quriladi. */
export interface YtdlpStart {
  tabId: number
  /** `YT_BEST` yoki ro'yxatdagi format id */
  formatId: string
  playlist: boolean
}

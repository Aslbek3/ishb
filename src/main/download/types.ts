export interface Bins {
  ytdlp: string
  ffmpeg: string
  ffprobe: string
}

export interface ProgressInfo {
  bytesDone: number
  totalBytes: number | null
  /** 0..1 yoki null (noma'lum) */
  progress: number | null
  /** bayt/soniya */
  speed: number
}

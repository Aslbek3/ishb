export const ErrorCode = {
  NO_INTERNET: 'NO_INTERNET',
  SITE_UNSUPPORTED: 'SITE_UNSUPPORTED',
  DRM_PROTECTED: 'DRM_PROTECTED',
  FFMPEG_FAIL: 'FFMPEG_FAIL',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  DISK_FULL: 'DISK_FULL',
  CANCELLED: 'CANCELLED',
  /** Ogohlantirish (xato emas): ffmpeg o'rniga JS remux ishlatildi */
  REMUX_JS_FALLBACK: 'REMUX_JS_FALLBACK',
  RESUMED_FROM_SCRATCH: 'RESUMED_FROM_SCRATCH',
  /** Kodek JS bilan ishlanmaydi; fayl .ts bo'lib saqlandi (ogohlantirish) */
  UNSUPPORTED_CODEC: 'UNSUPPORTED_CODEC',
  BAD_OUTPUT: 'BAD_OUTPUT',
  DASH_NO_INIT: 'DASH_NO_INIT'
} as const

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode]

export class OqimError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'OqimError'
  }
}

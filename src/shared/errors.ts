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
  DASH_NO_INIT: 'DASH_NO_INIT',
  /** yt-dlp: sayt kirishni talab qiladi (401/403, 'Sign in to confirm') */
  LOGIN_REQUIRED: 'LOGIN_REQUIRED',
  /** yt-dlp boshqa sabab bilan yiqildi (oxirgi qatorlar tafsilotda) */
  YTDLP_FAIL: 'YTDLP_FAIL',
  /** Yuklash vositasi (yt-dlp/ffmpeg) o'rnatilmadi, ishga tushmadi yoki bloklangan */
  TOOL_FAIL: 'TOOL_FAIL',
  /** Sahifada video belgisi topilmadi (yt-dlp urinishidan oldin) */
  NO_VIDEO: 'NO_VIDEO',
  /** Kutish vaqti tugadi */
  TIMEOUT: 'TIMEOUT',
  /** Sayt HTTP 401/403/404/5xx qaytardi (muddat tugashi emas) */
  HTTP_401: 'HTTP_401',
  HTTP_403: 'HTTP_403',
  HTTP_404: 'HTTP_404',
  /** Sayt juda ko'p so'rovdan keyin vaqtincha to'xtatdi (429) */
  HTTP_429: 'HTTP_429',
  HTTP_5XX: 'HTTP_5XX'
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

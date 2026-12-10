export const ErrorCode = {
  NO_INTERNET: 'NO_INTERNET',
  SITE_UNSUPPORTED: 'SITE_UNSUPPORTED',
  DRM_PROTECTED: 'DRM_PROTECTED',
  FFMPEG_FAIL: 'FFMPEG_FAIL',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  DISK_FULL: 'DISK_FULL',
  CANCELLED: 'CANCELLED'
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

import { app } from 'electron'
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { maskUrl } from './grouping'

const MAX_BYTES = 1024 * 1024

export interface CaptureLogRecord {
  url: string
  method: string
  status: number | null
  contentType: string | null
  headers: Record<string, string>
}

/** Bitta qator (sof): tokenlar maskalangan, sarlavhalar faqat bor/yo'qligi. */
export function formatCaptureLine(r: CaptureLogRecord, now: Date = new Date()): string {
  const has = (n: string): boolean => !!r.headers[n]
  return `${now.toISOString()} ${r.method} ${r.status ?? '-'} ct=${r.contentType ?? '-'} cookie=${has('cookie')} referer=${has('referer')} ua=${has('user-agent')} ${maskUrl(r.url)}`
}

export function logCapture(r: CaptureLogRecord): void {
  const line = formatCaptureLine(r)
  console.debug('[capture]', line)
  try {
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'capture.log')
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, file + '.1')
    } catch {
      /* fayl hali yo'q */
    }
    appendFileSync(file, line + '\n')
  } catch {
    /* log ixtiyoriy */
  }
}

import { existsSync } from 'node:fs'
import type { DownloadAddRequest, DownloadStatus, DownloadTask } from '../../shared/download'

/** Takror yuklashni aniqlash uchun kalitlar. Imzolangan havolalar har safar o'zgaradi, shuning uchun sahifa + yo'l kaliti ham bor. */
type Keyed = Pick<DownloadAddRequest, 'url' | 'kind' | 'quality'> & { pageUrl?: string }

function qualityKey(r: Keyed): string {
  const q = r.quality
  if (!q) return ''
  return [q.height ?? '', q.formatId ?? '', q.repId ?? '', q.playlist ? 'pl' : ''].join('/')
}

/** Oraliq (range/start/end) parametrlari va #fragment olib tashlanadi (capture/urlNorm.ts bilan bir xil qoida; unit test uchun bog'liqliksiz). */
const RANGE_PARAMS = new Set(['range', 'bytestart', 'byteend', 'byte_start', 'byte_end', 'bytes', 'start', 'end'])
function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw)
    u.hash = ''
    for (const k of [...u.searchParams.keys()]) if (RANGE_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k)
    return u.href
  } catch {
    return stripHash(raw)
  }
}

function stripQuery(url: string): string {
  try {
    const u = new URL(url)
    return u.origin + u.pathname
  } catch {
    return url.split(/[?#]/)[0]
  }
}

function stripHash(url: string): string {
  const i = url.indexOf('#')
  return i < 0 ? url : url.slice(0, i)
}

export function dedupeKeys(r: Keyed): string[] {
  const q = qualityKey(r)
  const keys = [`u|${r.kind}|${normalizeUrl(r.url)}|${q}`]
  if (r.pageUrl) keys.push(`p|${r.kind}|${stripHash(r.pageUrl)}|${stripQuery(r.url)}|${q}`)
  return keys
}

const LIVE: DownloadStatus[] = ['queued', 'active', 'paused']

/**
 * Shu so'rov bilan bir xil video allaqachon yuklanganmi (fayl diskda bor) yoki yuklanayaptimi.
 * Xato bergan/bekor qilinganlar takror hisoblanmaydi: ularni qayta urinish mumkin.
 */
export function findDuplicate(
  tasks: DownloadTask[],
  req: Keyed,
  fileExists: (p: string) => boolean = existsSync
): DownloadTask | undefined {
  const mine = new Set(dedupeKeys(req))
  let best: DownloadTask | undefined
  for (const t of tasks) {
    const isLive = LIVE.includes(t.status)
    if (!isLive && !(t.status === 'done' && t.outputPath && fileExists(t.outputPath))) continue
    if (!dedupeKeys(t).some((k) => mine.has(k))) continue
    // tugagan yuklash ustun: foydalanuvchi uni darhol ko'ra oladi
    if (!best || (t.status === 'done' && best.status !== 'done')) best = t
  }
  return best
}

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type { DownloadTask } from '../../shared/download'
import { ErrorCode, OqimError } from '../../shared/errors'
import { abortError, killTree, spawnFailMessage, tail } from './finalize'
import { SpeedMeter } from './speed'
import type { Bins, ProgressInfo } from './types'

const SKIP_HEADERS = new Set(['range', 'host', 'content-length', 'accept-encoding', 'connection', 'cookie'])
const FAR_FUTURE = 2147483647

export interface YtdlpNativeOptions {
  task: DownloadTask
  bins: Bins
  /** Chiqish yo'li kengaytmasiz; yt-dlp `<outBase>.<ext>` yaratadi. */
  outBase: string
  signal: AbortSignal
  onProgress: (p: ProgressInfo) => void
  /** Tezlik chegarasi (KB/s) → `--limit-rate`; null — cheklovsiz */
  limitRateKBps?: number | null
  /** Cookie fayli uchun vaqtinchalik papka (default os.tmpdir()). */
  tmpDir?: string
  /**
   * To'xtatilganda `<outBase>.*` qoldiqlarini o'chirish (default true). Pauza uchun `false` (yoki funksiya):
   * `.part` saqlanadi va keyingi ishga tushishda yt-dlp `-c` bilan davom ettiradi.
   */
  cleanupOnAbort?: boolean | (() => boolean)
}

export interface YtdlpNativeResult {
  file: string
  ext: string
  /** Oldingi `.part` bor edi, lekin yt-dlp davom eta olmadi va qaytadan boshladi. */
  resumedFromScratch: boolean
}

/** yt-dlp davom ettirganda yozadigan xabarlar ("Resuming download at byte N", fragment tiklash). */
const RESUME_MARKER = /resuming (?:download )?(?:at|from)|resume/i

function headerClean(s: string): string {
  return String(s).replace(/[\r\n]+/g, ' ').trim()
}

/** Netscape cookie fayli matni (Cookie sarlavhasidan). */
export function netscapeCookies(cookieHeader: string, url: string): string {
  let host = ''
  let secure = false
  try {
    const u = new URL(url)
    host = u.hostname
    secure = u.protocol === 'https:'
  } catch {
    return ''
  }
  const lines = ['# Netscape HTTP Cookie File']
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const name = part.slice(0, i).trim()
    const value = part.slice(i + 1).trim()
    if (!name || /[\t\r\n]/.test(name + value)) continue
    lines.push([host, 'FALSE', '/', secure ? 'TRUE' : 'FALSE', String(FAR_FUTURE), name, value].join('\t'))
  }
  return lines.join('\n') + '\n'
}

function mapFailure(text: string): OqimError {
  const t = tail(text, 600)
  if (/No space left|ENOSPC|not enough space/i.test(text)) return new OqimError(ErrorCode.DISK_FULL, t)
  if (/DRM[ -]protected|\bDRM\b/i.test(text)) return new OqimError(ErrorCode.DRM_PROTECTED, t)
  if (/HTTP Error 40[13]\b|\b40[13]\b.*(Forbidden|Unauthorized)/i.test(text)) return new OqimError(ErrorCode.TOKEN_EXPIRED, t)
  if (/HTTP Error 429\b|Too Many Requests/i.test(text)) return new OqimError(ErrorCode.HTTP_429, t)
  if (/Unsupported URL/i.test(text)) return new OqimError(ErrorCode.SITE_UNSUPPORTED, t)
  if (
    /Unable to download|getaddrinfo|Name or service not known|Failed to resolve|timed out|Network is unreachable|WinError 100(51|60|61)|Temporary failure in name resolution|Connection (refused|reset)/i.test(
      text
    )
  )
    return new OqimError(ErrorCode.NO_INTERNET, t)
  return new OqimError(ErrorCode.YTDLP_FAIL, t || 'yt-dlp failed')
}

async function findOutputs(outBase: string): Promise<string[]> {
  const dir = dirname(outBase)
  const prefix = basename(outBase) + '.'
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  return names.filter((n) => n.startsWith(prefix)).map((n) => join(dir, n))
}

const isTemp = (f: string): boolean => /\.(part|ytdl|json|temp|tmp)$/i.test(f) || /-Frag\d+/i.test(f)

/** `<outBase>.*` ichidagi `.part` fayllarning jami hajmi (davom ettirish uchun boshlang'ich bayt). */
async function partBytes(outBase: string): Promise<number> {
  let n = 0
  for (const f of await findOutputs(outBase)) {
    if (/\.part$/i.test(f)) n += (await stat(f).catch(() => null))?.size ?? 0
  }
  return n
}

async function removeOutputs(outBase: string): Promise<void> {
  for (const f of await findOutputs(outBase)) await rm(f, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
}

export async function runYtdlpNative(opts: YtdlpNativeOptions): Promise<YtdlpNativeResult> {
  const { task, bins, outBase, signal, onProgress } = opts
  if (signal.aborted) throw abortError()
  // HLS fragment yuklagich `.part` ni faqat `.ytdl` (fragment holati, index >= 1) bilan davom ettira oladi.
  // Aks holda yt-dlp `.part` ga oxiridan qo'shib yozadi va chiqish BUZILADI — bunday `.part` o'chirilib, qaytadan boshlanadi.
  let staleParts = false
  if (task.kind === 'hls') {
    for (const f of await findOutputs(outBase)) {
      if (!/\.part$/i.test(f)) continue
      const state = f.replace(/\.part$/i, '.ytdl')
      let idx = 0
      try {
        const j = JSON.parse(await readFile(state, 'utf8')) as { downloader?: { current_fragment?: { index?: number } } }
        idx = j.downloader?.current_fragment?.index ?? 0
      } catch {
        idx = 0
      }
      if (idx < 1) {
        await rm(f, { force: true })
        await rm(state, { force: true })
        staleParts = true
      }
    }
  }
  const startBytes = await partBytes(outBase)
  let sawResume = false
  let reported = startBytes
  if (startBytes > 0) {
    // Pauzadan keyin foiz nolga sakramasligi uchun darhol mavjud `.part` hajmini ko'rsatamiz
    const total = task.totalBytes
    onProgress({
      bytesDone: startBytes,
      totalBytes: total,
      progress: total && total > 0 ? Math.min(1, startBytes / total) : task.progress,
      speed: 0
    })
  }

  const isHls = task.kind === 'hls'
  const url = isHls ? (task.quality?.videoUrl ?? task.url) : task.url
  const height = task.quality?.height

  const args = [
    '--hls-prefer-native',
    '-N', '4',
    ...(opts.limitRateKBps ? ['--limit-rate', `${Math.round(opts.limitRateKBps)}K`] : []),
    // --no-part YO'Q: yt-dlp standart `.part` bilan yozadi; to'xtatilsa saqlanadi va `-c` bilan davom etadi
    ...(startBytes > 0 ? ['-c'] : []),
    '--no-playlist',
    '--no-warnings',
    // Zaxira rejim ffmpeg'ni umuman chaqirmaydi: yt-dlp o'z yonidagi ffmpeg'ni topib, fixup/postprocess qilmasin
    // (OS siyosati ffmpeg'ni ba'zan o'tkazib yuborsa, 'Postprocessing: Conversion failed' chiqardi). Mavjud bo'lmagan yo'l — "ffmpeg yo'q".
    '--ffmpeg-location',
    join(dirname(bins.ytdlp), '__oqim_no_ffmpeg__'),
    '--newline',
    '--no-colors',
    '--progress-template',
    'download:%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s',
    // ffmpeg yo'q: birlashtirish mumkin emas — yagona (video+audio) format
    '-f', height ? `b[height<=${height}]/b/bv` : 'b/bv',
    // HLS: xom MPEG-TS baytlari (yt-dlp generic .mp4 deb nomlaydi); DASH: yt-dlp o'zi tanlaydi
    '-o', isHls ? `${outBase}.ts` : `${outBase}.%(ext)s`
  ]

  let cookie = ''
  for (const [k, v] of Object.entries(task.headers ?? {})) {
    const key = k.toLowerCase()
    const val = headerClean(v)
    if (!val) continue
    if (key === 'cookie') {
      cookie = val
      continue
    }
    if (SKIP_HEADERS.has(key)) continue
    if (key === 'user-agent') args.push('--user-agent', val)
    else if (key === 'referer') args.push('--referer', val)
    else {
      const name = k.replace(/[\r\n:]+/g, '').trim()
      if (name) args.push('--add-header', `${name}:${val}`)
    }
  }

  let cookieFile: string | null = null
  try {
    if (cookie) {
      const text = netscapeCookies(cookie, url)
      if (text.split('\n').length > 2) {
        cookieFile = join(opts.tmpDir ?? tmpdir(), `oqim-ck-${randomBytes(6).toString('hex')}.txt`)
        await writeFile(cookieFile, text, { encoding: 'utf8', mode: 0o600 })
        args.push('--cookies', cookieFile)
      }
    }
    args.push('--', url)

    await new Promise<void>((resolve, reject) => {
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(bins.ytdlp, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (e) {
        return reject(new OqimError(ErrorCode.TOOL_FAIL, `yt-dlp blocked: ${spawnFailMessage(e as Error)}`))
      }
      const { stdout, stderr } = child
      const meter = new SpeedMeter()
      let out = ''
      let err = ''
      let buf = ''
      let last = 0
      let settled = false

      const onAbort = (): void => {
        if (child.pid) killTree(child.pid)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      const settle = (e?: unknown): void => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        if (e) reject(e)
        else resolve()
      }

      const num = (s: string): number | null => {
        const n = Number(s)
        return s !== '' && s !== 'NA' && s !== 'None' && Number.isFinite(n) ? n : null
      }
      const line = (l: string): void => {
        const m = /^(\d+(?:\.\d+)?|NA|None)\|([^|]*)\|([^|]*)\|([^|]*)$/.exec(l)
        if (!m) {
          out = tail(out + l + '\n', 4000)
          if (RESUME_MARKER.test(l)) sawResume = true
          return
        }
        // `.part` hajmi hisobga olinadi: foiz pauzadan keyin pasaymaydi
        const done = Math.max(num(m[1]) ?? 0, startBytes > 0 ? reported : 0)
        reported = done
        const total = num(m[2]) ?? num(m[3])
        const now = Date.now()
        const own = meter.push(done, now)
        if (now - last < 200 && !(total !== null && done >= total)) return
        last = now
        const ys = num(m[4])
        onProgress({
          bytesDone: done,
          totalBytes: total,
          progress: total && total > 0 ? Math.max(0, Math.min(1, done / total)) : null,
          speed: ys !== null && ys > 0 ? ys : own
        })
      }

      stdout?.setEncoding('utf8').on('data', (c: string) => {
        buf += c
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (l) line(l)
        }
      })
      stderr?.setEncoding('utf8').on('data', (c: string) => (err = tail(err + c, 4000)))
      child.on('error', (e) => {
        settle(new OqimError(ErrorCode.TOOL_FAIL, `yt-dlp blocked: ${spawnFailMessage(e)}`))
      })
      child.on('close', (code) => {
        if (signal.aborted) return settle(abortError())
        if (code !== 0) return settle(mapFailure(`${err}\n${out}`.trim() || `yt-dlp exit ${code}`))
        settle()
      })
      if (signal.aborted) onAbort()
    })
  } catch (e) {
    const co = opts.cleanupOnAbort ?? true
    if (signal.aborted && (typeof co === 'function' ? co() : co)) await removeOutputs(outBase)
    throw e
  } finally {
    if (cookieFile) await rm(cookieFile, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  }

  const files = (await findOutputs(outBase)).filter((f) => !isTemp(f))
  if (!files.length) throw new OqimError(ErrorCode.YTDLP_FAIL, 'yt-dlp produced no output file')
  let best = files[0]
  let bestSize = -1
  for (const f of files) {
    const s = (await stat(f)).size
    if (s > bestSize) {
      best = f
      bestSize = s
    }
  }
  return { file: best, ext: extname(best).replace(/^\./, '').toLowerCase(), resumedFromScratch: staleParts || (task.kind !== 'hls' && startBytes > 0 && !sawResume) }
}

import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { ErrorCode, OqimError } from '../../shared/errors'
import { YT_BEST, type YtListing, type YtPlaylist } from '../../shared/ytdlp'
import { abortError, killTree, spawnFailMessage } from '../download/finalize'
import { SpeedMeter } from '../download/speed'
import type { ProgressInfo } from '../download/types'
import { writeCookieFile, type CookieFile, type CookieLike } from './cookies'
import { lastLines, mapYtdlpError, parseFormats, parsePlaylistItem, parseProgress } from './parse'

/** yt-dlp jarayonini ishga tushiradi (testlarda soxta yt-dlp bilan almashtiriladi). */
export type Spawner = (args: string[]) => ChildProcess

export function ytdlpSpawner(bin: string): Spawner {
  return (args) =>
    spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // `│` va boshqa belgilar to'g'ri chiqsin
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
}

/** Sahifa uchun yt-dlp'ga beriladigan umumiy kontekst. */
export interface PageRequest {
  url: string
  /** Referer, User-Agent, Origin va boshqa ushlangan sarlavhalar. Cookie bu yerda emas — fayl orqali beriladi. */
  headers: Record<string, string>
}

export interface PageEnv {
  spawn: Spawner
  /** Sahifaning eTLD+1 cookie'lari (HttpOnly bilan). Berilmasa cookie uzatilmaydi. */
  getCookies?: (pageUrl: string) => Promise<CookieLike[]>
  /** `userData/tmp` — cookie fayllari */
  tmpDir: string
  /** `userData/logs` — yt-dlp to'liq chiqishi (xato bo'lganda) */
  logDir: string
}

const SKIP_HEADERS = new Set(['range', 'host', 'content-length', 'accept-encoding', 'connection', 'cookie', 'if-range', 'if-none-match'])

const clean = (s: string): string => String(s).replace(/[\r\n]+/g, ' ').trim()

/** Referer / User-Agent / qo'shimcha sarlavhalar → yt-dlp argumentlari. Cookie sarlavhasi o'tkazilmaydi. */
export function headerArgs(headers: Record<string, string>): string[] {
  const args: string[] = []
  for (const [k, v] of Object.entries(headers ?? {})) {
    const key = k.toLowerCase()
    const val = clean(v)
    if (!val || SKIP_HEADERS.has(key)) continue
    if (key === 'user-agent') args.push('--user-agent', val)
    else if (key === 'referer') args.push('--referer', val)
    else {
      const name = k.replace(/[\r\n:]+/g, '').trim()
      if (name) args.push('--add-header', `${name}:${val}`)
    }
  }
  return args
}

/** `-f` ifodasi. `null`/`YT_BEST` — eng yaxshi mp4; ffmpeg ishlamasa faqat tayyor (birlashtirishsiz) formatlar. */
export function formatSelector(formatId: string | null, canMerge: boolean, videoOnly = false): string {
  if (!formatId || formatId === YT_BEST) return canMerge ? 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b' : 'b[ext=mp4]/b'
  if (!/^[\w.-]+$/.test(formatId)) throw new OqimError(ErrorCode.YTDLP_FAIL, 'bad format id')
  return videoOnly && canMerge ? `${formatId}+ba/${formatId}` : formatId
}

// ---------- chiqishni yig'ish ----------

interface Collected {
  code: number | null
  out: string
  err: string
}

const MAX_RAW = 2_000_000

function collect(child: ChildProcess, signal?: AbortSignal, onLine?: (line: string, stream: 'out' | 'err') => void): Promise<Collected> {
  return new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    let bo = ''
    let be = ''
    let settled = false
    const onAbort = (): void => {
      if (child.pid) killTree(child.pid)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = (fn: () => void): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const feed = (chunk: string, stream: 'out' | 'err'): void => {
      if (stream === 'out') out = (out + chunk).slice(-MAX_RAW)
      else err = (err + chunk).slice(-MAX_RAW)
      if (!onLine) return
      let buf = (stream === 'out' ? bo : be) + chunk
      let i: number
      while ((i = buf.search(/\r|\n/)) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line) onLine(line, stream)
      }
      if (stream === 'out') bo = buf
      else be = buf
    }
    child.stdout?.setEncoding('utf8').on('data', (c: string) => feed(c, 'out'))
    child.stderr?.setEncoding('utf8').on('data', (c: string) => feed(c, 'err'))
    child.on('error', (e) => done(() => reject(new OqimError(ErrorCode.TOOL_FAIL, `yt-dlp ishga tushmadi: ${spawnFailMessage(e)}`))))
    child.on('close', (code) => {
      if (onLine) {
        if (bo.trim()) onLine(bo.trim(), 'out')
        if (be.trim()) onLine(be.trim(), 'err')
      }
      done(() => (signal?.aborted ? reject(abortError()) : resolve({ code, out, err })))
    })
    if (signal?.aborted) onAbort()
  })
}

export class PageJobError extends OqimError {
  constructor(
    code: ErrorCode,
    message: string,
    readonly logFile: string | null
  ) {
    super(code, message)
    this.name = 'PageJobError'
  }
}

async function writeLog(dir: string, jobId: string, text: string): Promise<string | null> {
  try {
    await mkdir(dir, { recursive: true })
    const file = join(dir, `ytdlp-${jobId}.log`)
    await writeFile(file, text, 'utf8')
    return file
  } catch {
    return null
  }
}

async function withCookies<T>(env: PageEnv, pageUrl: string, jobId: string, fn: (cookiePath: string | null) => Promise<T>): Promise<T> {
  let file: CookieFile | null = null
  try {
    const cookies = env.getCookies ? await env.getCookies(pageUrl) : []
    if (cookies.length) file = await writeCookieFile(env.tmpDir, jobId, cookies)
    return await fn(file?.path ?? null)
  } finally {
    // tugasa, bekor qilinsa va xato bo'lsa — har holda o'chadi
    await file?.remove()
  }
}

const commonArgs = (req: PageRequest, cookiePath: string | null): string[] => [
  '--no-colors',
  ...(cookiePath ? ['--cookies', cookiePath] : []),
  ...headerArgs(req.headers)
]

// ---------- formatlar ro'yxati ----------

export interface ListOptions extends PageEnv {
  req: PageRequest
  signal?: AbortSignal
  jobId?: string
  timeoutMs?: number
}

/** `-F` bilan formatlar (+ pleylist aniqlash, parallel). Xatolar `OqimError` (LOGIN_REQUIRED, DRM_PROTECTED, ...). */
export async function listPageFormats(o: ListOptions): Promise<YtListing> {
  const jobId = o.jobId ?? `ls-${randomBytes(6).toString('hex')}`
  const ac = new AbortController()
  const onAbort = (): void => ac.abort()
  o.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 90_000)
  let timedOut = false
  ac.signal.addEventListener('abort', () => (timedOut = !o.signal?.aborted), { once: true })
  try {
    return await withCookies(o, o.req.url, jobId, async (cookiePath) => {
      const base = commonArgs(o.req, cookiePath)
      const run = (args: string[]): Promise<Collected> => {
        let child: ChildProcess
        try {
          child = o.spawn(args)
        } catch (e) {
          throw new OqimError(ErrorCode.TOOL_FAIL, `yt-dlp ishga tushmadi: ${spawnFailMessage(e as Error)}`)
        }
        return collect(child, ac.signal)
      }
      const formats = run([...base, '-F', '--no-playlist', '--playlist-items', '1', '--', o.req.url])
      // Pleylist aniqlash: xato bersa e'tiborsiz (faqat qo'shimcha imkoniyat)
      const probe = run([
        ...base,
        '--flat-playlist',
        '--yes-playlist',
        '--playlist-items',
        '1',
        '--print',
        'PL|%(playlist_id)s|%(playlist_title)s|%(playlist_count)s',
        '--',
        o.req.url
      ]).catch(() => null)
      let f: Collected
      try {
        f = await formats
      } catch (e) {
        if (timedOut) throw new OqimError(ErrorCode.YTDLP_FAIL, 'yt-dlp javob bermadi (vaqt tugadi)')
        throw e
      }
      const p = await probe
      if (f.code !== 0) {
        const m = mapYtdlpError(`${f.err}\n${f.out}`)
        const logFile = await writeLog(o.logDir, jobId, `${f.err}\n${f.out}`)
        throw new PageJobError(m.code, m.detail, logFile)
      }
      const list = parseFormats(f.out)
      if (!list.length) {
        const logFile = await writeLog(o.logDir, jobId, `${f.err}\n${f.out}`)
        throw new PageJobError(ErrorCode.YTDLP_FAIL, lastLines(`${f.out}\n${f.err}`, 5) || 'formatlar topilmadi', logFile)
      }
      return { formats: list, playlist: p && p.code === 0 ? parsePlaylistProbe(p.out) : null }
    })
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', onAbort)
  }
}

/** `PL|id|title|count` — id `NA` bo'lsa pleylist emas. */
export function parsePlaylistProbe(out: string): YtPlaylist | null {
  for (const line of out.split(/\r?\n/)) {
    const m = /^PL\|([^|]*)\|([^|]*)\|(.*)$/.exec(line.trim())
    if (!m) continue
    const id = m[1].trim()
    if (!id || id === 'NA' || id === 'None') continue
    const n = Number(m[3])
    return { title: m[2] && m[2] !== 'NA' ? m[2] : null, count: Number.isFinite(n) && m[3] !== '' ? n : null }
  }
  return null
}

// ---------- yuklash ----------

export interface PageJobOptions extends PageEnv {
  req: PageRequest
  jobId: string
  /** `-f` ifodasi (`formatSelector` natijasi) */
  selector: string
  playlist: boolean
  canMerge: boolean
  /** ffmpeg joylashgan papka (birlashtirish uchun); canMerge bo'lmasa berilmaydi */
  ffmpegDir?: string
  /** Bitta video: kengaytmasiz fayl yo'li. Pleylist: papka yo'li. */
  outBase: string
  signal: AbortSignal
  onProgress: (p: ProgressInfo) => void
  /** Tezlik chegarasi (KB/s) → `--limit-rate`; null — cheklovsiz */
  limitRateKBps?: number | null
  cleanupOnAbort?: boolean | (() => boolean)
}

export interface PageJobResult {
  /** Tayyor fayl (pleylistda — papka) */
  file: string
  isFolder: boolean
}

const isTemp = (f: string): boolean => /\.(part|ytdl|json|temp|tmp)$/i.test(f) || /-Frag\d+/i.test(f)

async function findOutputs(outBase: string): Promise<string[]> {
  const dir = dirname(outBase)
  const prefix = basename(outBase) + '.'
  try {
    return (await readdir(dir)).filter((n) => n.startsWith(prefix)).map((n) => join(dir, n))
  } catch {
    return []
  }
}

async function removeLeftovers(o: PageJobOptions): Promise<void> {
  if (o.playlist) {
    try {
      for (const n of await readdir(o.outBase)) if (isTemp(n)) await rm(join(o.outBase, n), { force: true })
    } catch {
      /* papka yo'q */
    }
    return
  }
  for (const f of await findOutputs(o.outBase)) await rm(f, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
}

const esc = (p: string): string => p.replace(/%/g, '%%')

export async function runPageJob(o: PageJobOptions): Promise<PageJobResult> {
  if (o.signal.aborted) throw abortError()
  const tmpl = o.playlist ? `${esc(o.outBase)}/%(playlist_index)02d - %(title)s.%(ext)s` : `${esc(o.outBase)}.%(ext)s`
  if (o.playlist) await mkdir(o.outBase, { recursive: true })
  return withCookies(o, o.req.url, o.jobId, async (cookiePath) => {
    const args = [
      ...commonArgs(o.req, cookiePath),
      o.playlist ? '--yes-playlist' : '--no-playlist',
      // --no-progress-table yt-dlp'da yo'q ("no such option"): --newline yetarli, har progress alohida qatorda
      '--newline',
      '-N',
      '4',
      ...(o.limitRateKBps ? ['--limit-rate', `${Math.round(o.limitRateKBps)}K`] : []),
      '-f',
      o.selector,
      ...(o.canMerge ? ['--merge-output-format', 'mp4', ...(o.ffmpegDir ? ['--ffmpeg-location', o.ffmpegDir] : [])] : []),
      '-o',
      tmpl,
      '--',
      o.req.url
    ]
    let child: ChildProcess
    try {
      child = o.spawn(args)
    } catch (e) {
      throw new PageJobError(ErrorCode.TOOL_FAIL, `yt-dlp ishga tushmadi: ${spawnFailMessage(e as Error)}`, null)
    }
    const meter = new SpeedMeter()
    let item = { index: 1, of: 1 }
    let best = 0
    let last = 0
    let all = ''
    const onLine = (line: string, stream: 'out' | 'err'): void => {
      all += `${stream === 'err' ? '[stderr] ' : ''}${line}\n`
      const it = parsePlaylistItem(line)
      if (it) {
        item = it
        best = 0
        return
      }
      const p = parseProgress(line)
      if (!p) return
      best = o.playlist ? p.percent : Math.max(best, p.percent) // video+audio ikki bosqichda foiz pasaymasin
      const now = Date.now()
      const total = p.total
      const done = total ? Math.round((total * p.percent) / 100) : 0
      const own = meter.push(done, now)
      if (now - last < 200 && p.percent < 100) return
      last = now
      const frac = o.playlist ? (item.index - 1 + p.percent / 100) / Math.max(1, item.of) : best / 100
      o.onProgress({
        bytesDone: done,
        totalBytes: total,
        progress: Math.max(0, Math.min(1, frac)),
        speed: p.speed ?? own
      })
    }
    let res: Collected
    try {
      res = await collect(child, o.signal, onLine)
    } catch (e) {
      if (o.signal.aborted) {
        const co = o.cleanupOnAbort ?? true
        if (typeof co === 'function' ? co() : co) await removeLeftovers(o)
        throw e
      }
      const logFile = await writeLog(o.logDir, o.jobId, all)
      if (e instanceof OqimError) throw new PageJobError(e.code, e.message, logFile)
      throw e
    }
    if (res.code !== 0) {
      const m = mapYtdlpError(`${res.err}\n${res.out}`)
      const logFile = await writeLog(o.logDir, o.jobId, all || `${res.err}\n${res.out}`)
      throw new PageJobError(m.code, m.detail, logFile)
    }
    if (o.playlist) {
      let n = 0
      try {
        n = (await readdir(o.outBase)).filter((x) => !isTemp(x)).length
      } catch {
        n = 0
      }
      if (!n) throw new PageJobError(ErrorCode.YTDLP_FAIL, 'yt-dlp pleylistdan hech narsa yuklamadi', await writeLog(o.logDir, o.jobId, all))
      return { file: o.outBase, isFolder: true }
    }
    const files = (await findOutputs(o.outBase)).filter((f) => !isTemp(f))
    if (!files.length) throw new PageJobError(ErrorCode.YTDLP_FAIL, 'yt-dlp chiqish faylini yaratmadi', await writeLog(o.logDir, o.jobId, all))
    let bestFile = files[0]
    let bestSize = -1
    for (const f of files) {
      const s = (await stat(f)).size
      if (s > bestSize) {
        bestFile = f
        bestSize = s
      }
    }
    return { file: bestFile, isFolder: false }
  })
}

export const outputExt = (file: string): string => extname(file).replace(/^\./, '').toLowerCase()

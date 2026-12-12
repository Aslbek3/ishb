import { spawn } from 'node:child_process'
import type { DownloadTask } from '../../shared/download'
import { ErrorCode, OqimError } from '../../shared/errors'
import { abortError, ffHeaders, killTree, parseProgressLine, probeMedia, spawnFailMessage, tail, type ProbeStream } from './finalize'
import { registrableDomain } from '../ytdlp/cookies'
import { describeHeaders, maskArgs, maskUrl, type LogFn } from './dlog'
import { isAbort } from './ranged'
import { SpeedMeter } from './speed'
import type { Bins, ProgressInfo } from './types'

const WHITELIST = 'file,http,https,tcp,tls,crypto'

function reqHeaders(h: Record<string, string>): Record<string, string> {
  const drop = new Set(['range', 'host', 'content-length', 'accept-encoding', 'connection'])
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(h ?? {})) if (!drop.has(k.toLowerCase())) out[k] = v
  return out
}

function httpCode(status: number): OqimError | null {
  if (status === 401) return new OqimError(ErrorCode.HTTP_401, `HTTP ${status}`)
  if (status === 403) return new OqimError(ErrorCode.HTTP_403, `HTTP ${status}`)
  if (status === 404) return new OqimError(ErrorCode.HTTP_404, `HTTP ${status}`)
  if (status >= 500 && status <= 599) return new OqimError(ErrorCode.HTTP_5XX, `HTTP ${status}`)
  return null
}

/** Playlist matni; null — olinmadi. 401/403/404 bo'lsa ffmpeg ham o'tmaydi: darrov aniq xato (log bilan). */
async function fetchText(url: string, headers: Record<string, string>, signal: AbortSignal, log?: LogFn): Promise<string | null> {
  try {
    log?.(`GET ${maskUrl(url)}\n  so'rov sarlavhalari:\n    ${describeHeaders(reqHeaders(headers))}`)
    const res = await fetch(url, { headers: reqHeaders(headers), signal, redirect: 'follow' })
    const rh: string[] = []
    res.headers.forEach((v, k) => rh.push(`${k}: ${/^set-cookie$/i.test(k) ? '<maskalangan>' : v}`))
    log?.(`  javob: HTTP ${res.status}\n    ${rh.join('\n    ')}`)
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) throw httpCode(res.status) as OqimError
      return null
    }
    return await res.text()
  } catch (e) {
    if (e instanceof OqimError) throw e
    if (isAbort(e) || signal.aborted) throw abortError()
    log?.(`  fetch xatosi: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}

function hlsDuration(text: string): number | null {
  if (text.includes('#EXT-X-STREAM-INF')) return null
  let sum = 0
  for (const m of text.matchAll(/#EXTINF:([0-9.]+)/g)) sum += Number(m[1])
  return sum > 0 ? sum : null
}

function mpdDuration(text: string): number | null {
  const m = /mediaPresentationDuration="P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?"/.exec(text)
  if (!m) return null
  const s = Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)
  return s > 0 ? s : null
}

function pickDash(streams: ProbeStream[], height: number | null | undefined): { v: number | null; a: number | null } {
  const vids = streams.filter((s) => s.type === 'video')
  const auds = streams.filter((s) => s.type === 'audio')
  const br = (s: ProbeStream): number => s.bitRate ?? 0
  let v: ProbeStream | undefined
  if (height != null) {
    const m = vids.filter((s) => s.height === height)
    if (m.length) v = m.reduce((a, b) => (br(b) > br(a) ? b : a))
  }
  if (!v && vids.length) {
    v = vids.reduce((a, b) => {
      const pa = (a.height ?? 0) * (a.width ?? 0)
      const pb = (b.height ?? 0) * (b.width ?? 0)
      return pb > pa || (pb === pa && br(b) > br(a)) ? b : a
    })
  }
  const a = auds.length ? auds.reduce((x, y) => (br(y) > br(x) ? y : x)) : undefined
  return { v: v?.index ?? null, a: a?.index ?? null }
}

/** ffmpeg stderr'idan HTTP holatini topadi: "Server returned 403 Forbidden", "HTTP error 403". */
export function httpStatusOf(text: string): number | null {
  const m = /Server returned (\d{3})|HTTP error (\d{3})|\b(40[134]) (?:Forbidden|Unauthorized|Not Found)\b|\b(5\d\d) (?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)/i.exec(text)
  if (!m) return null
  return Number(m[1] ?? m[2] ?? m[3] ?? m[4])
}

export function mapStderr(text: string): OqimError {
  const t = tail(text)
  if (/ENOSPC|No space left/i.test(text)) return new OqimError(ErrorCode.DISK_FULL, t)
  const st = httpStatusOf(text)
  if (st === 410 || /\b(expired|signature has expired)\b/i.test(text)) return new OqimError(ErrorCode.TOKEN_EXPIRED, t)
  if (st !== null) {
    const e = httpCode(st)
    if (e) return new OqimError(e.code, t)
  }
  if (/Name or service not known|Connection refused|timed out|Failed to resolve|getaddrinfo|Network is unreachable/i.test(text))
    return new OqimError(ErrorCode.NO_INTERNET, t)
  return new OqimError(ErrorCode.FFMPEG_FAIL, t || 'ffmpeg failed')
}

export interface SplitHeaders {
  userAgent: string | null
  referer: string | null
  cookie: string | null
  /** qolgan sarlavhalar (-headers uchun) */
  rest: Record<string, string>
}

/** UA/Referer/Cookie ajratib olinadi (ffmpeg'ga alohida variantlar bilan beriladi, -headers'da takrorlanmaydi). */
export function splitHeaders(h: Record<string, string>): SplitHeaders {
  const out: SplitHeaders = { userAgent: null, referer: null, cookie: null, rest: {} }
  for (const [k, v0] of Object.entries(h ?? {})) {
    const v = String(v0).replace(/[\r\n]+/g, ' ')
    const lk = k.toLowerCase()
    if (lk === 'user-agent') out.userAgent = v
    else if (lk === 'referer') out.referer = v
    else if (lk === 'cookie') out.cookie = v
    else out.rest[k] = v
  }
  return out
}

/** Cookie sarlavhasi → ffmpeg `-cookies` (har qator: `name=value; path=/; domain=.example.com`). */
export function ffmpegCookies(cookieHeader: string | null, url: string): string | null {
  if (!cookieHeader) return null
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return null
  }
  const domain = registrableDomain(host)
  if (!domain) return null
  const lines: string[] = []
  for (const part of cookieHeader.split(';')) {
    const p = part.trim()
    const eq = p.indexOf('=')
    if (eq <= 0) continue
    lines.push(`${p.slice(0, eq).trim()}=${p.slice(eq + 1).trim()}; path=/; domain=.${domain}`)
  }
  return lines.length ? lines.join('\n') + '\n' : null
}

export interface FfmpegArgsInput {
  headers: Record<string, string>
  /** Kirish URL'lari (tartib bilan: 0, 1...) */
  inputs: string[]
  /** HLS: #EXT-X-MAP/kalit fayllari uchun -allowed_extensions ALL */
  hls: boolean
  maps: string[]
  bsf: boolean
  outPath: string
}

/** ffmpeg argv (sof funksiya, testlanadi). Cookie qiymatlari faqat argv ichida; jurnalga maskalab yoziladi. */
export function buildFfmpegArgs(o: FfmpegArgsInput): string[] {
  const sh = splitHeaders(o.headers)
  const blob = ffHeaders(sh.rest)
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error']
  for (const url of o.inputs) {
    args.push('-protocol_whitelist', WHITELIST)
    if (o.hls) args.push('-allowed_extensions', 'ALL')
    if (sh.userAgent) args.push('-user_agent', sh.userAgent)
    if (sh.referer) args.push('-referer', sh.referer)
    const ck = ffmpegCookies(sh.cookie, url)
    if (ck) args.push('-cookies', ck)
    if (blob) args.push('-headers', blob)
    args.push('-i', url)
  }
  args.push(...o.maps, '-c', 'copy')
  if (o.bsf) args.push('-bsf:a', 'aac_adtstoasc')
  args.push('-progress', 'pipe:1', '-nostats', '-f', 'mp4', o.outPath)
  return args
}

export async function runStreamJob(opts: {
  task: DownloadTask
  bins: Bins
  outPath: string
  signal: AbortSignal
  onProgress: (p: ProgressInfo) => void
  log?: LogFn
}): Promise<void> {
  const { task, bins, outPath, signal, onProgress, log } = opts
  if (signal.aborted) throw abortError()

  let duration: number | null = null
  let inputs: string[] = []
  let maps: string[] = []
  let bsf = false

  if (task.kind === 'dash') {
    const [text, probe] = await Promise.all([
      fetchText(task.url, task.headers, signal, log),
      probeMedia(bins.ffprobe, task.url, { headers: task.headers, signal })
    ])
    duration = (text ? mpdDuration(text) : null) ?? (probe.duration > 0 ? probe.duration : null)
    const pick = pickDash(probe.streams, task.quality?.height)
    inputs = [task.url]
    if (pick.v !== null) maps.push('-map', `0:${pick.v}`)
    else maps.push('-map', '0:v?')
    if (pick.a !== null) maps.push('-map', `0:${pick.a}`)
  } else {
    const videoInput = task.quality?.videoUrl ?? task.url
    const audioUrl = task.quality?.audioUrl
    const text = await fetchText(videoInput, task.headers, signal, log)
    duration = text ? hlsDuration(text) : null
    let audioCodec: string | null | undefined // undefined: noma'lum
    try {
      const probe = await probeMedia(bins.ffprobe, audioUrl ?? videoInput, { headers: task.headers, signal })
      if (duration === null && probe.duration > 0) duration = probe.duration
      const a = probe.streams.find((s) => s.type === 'audio')
      audioCodec = a ? a.codec : null
    } catch (e) {
      if (signal.aborted || isAbort(e)) throw abortError()
    }
    bsf = audioCodec === undefined || audioCodec === 'aac'
    inputs = audioUrl ? [videoInput, audioUrl] : [videoInput]
    maps = audioUrl ? ['-map', '0:v:0?', '-map', '1:a:0'] : ['-map', '0:v:0?', '-map', '0:a?']
  }

  const args = buildFfmpegArgs({ headers: task.headers, inputs, hls: task.kind === 'hls', maps, bsf, outPath })
  log?.(`ffmpeg: ${bins.ffmpeg} ${maskArgs(args)}`)

  await new Promise<void>((resolve, reject) => {
    const child = spawn(bins.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const meter = new SpeedMeter()
    let err = ''
    let full = ''
    let buf = ''
    let secs = 0
    let size = 0
    let last = 0
    let settled = false

    const emit = (force: boolean, end = false): void => {
      const now = Date.now()
      if (!force && now - last < 200) return
      last = now
      const speed = meter.push(size, now)
      const progress = end ? (duration ? 1 : null) : duration ? Math.max(0, Math.min(1, secs / duration)) : null
      onProgress({ bytesDone: size, totalBytes: null, progress, speed })
    }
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

    child.stdout.setEncoding('utf8').on('data', (c: string) => {
      buf += c
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        const s = parseProgressLine(line)
        if (s !== null) {
          secs = s
          emit(false)
          continue
        }
        const m = /^total_size=(\d+)/.exec(line)
        if (m) size = Number(m[1])
        else if (line === 'progress=end') emit(true, true)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (c: string) => {
      err = tail(err + c, 4000)
      full += c
    })
    child.on('error', (e) => {
      log?.(`ffmpeg ishga tushmadi: ${e.message}`)
      settle(new OqimError(ErrorCode.FFMPEG_FAIL, spawnFailMessage(e)))
    })
    child.on('close', (code) => {
      log?.(`ffmpeg tugadi: kod ${code}\n--- stderr ---\n${full}\n--- /stderr ---`)
      if (signal.aborted) return settle(abortError())
      if (code !== 0) return settle(mapStderr(err || `ffmpeg exit ${code}`))
      settle()
    })
    if (signal.aborted) onAbort()
  })
}

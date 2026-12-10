import { spawn } from 'node:child_process'
import type { DownloadTask } from '../../shared/download'
import { ErrorCode, OqimError } from '../../shared/errors'
import { abortError, ffHeaders, killTree, parseProgressLine, probeMedia, spawnFailMessage, tail, type ProbeStream } from './finalize'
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

async function fetchText(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: reqHeaders(headers), signal, redirect: 'follow' })
    if (!res.ok) return null
    return await res.text()
  } catch (e) {
    if (isAbort(e) || signal.aborted) throw abortError()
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

function mapStderr(text: string): OqimError {
  const t = tail(text)
  if (/ENOSPC|No space left/i.test(text)) return new OqimError(ErrorCode.DISK_FULL, t)
  if (/\b40[13]\b|Server returned 4/i.test(text)) return new OqimError(ErrorCode.TOKEN_EXPIRED, t)
  if (/Name or service not known|Connection refused|timed out|Failed to resolve|getaddrinfo|Network is unreachable/i.test(text))
    return new OqimError(ErrorCode.NO_INTERNET, t)
  return new OqimError(ErrorCode.FFMPEG_FAIL, t || 'ffmpeg failed')
}

export async function runStreamJob(opts: {
  task: DownloadTask
  bins: Bins
  outPath: string
  signal: AbortSignal
  onProgress: (p: ProgressInfo) => void
}): Promise<void> {
  const { task, bins, outPath, signal, onProgress } = opts
  if (signal.aborted) throw abortError()
  const headers = ffHeaders(task.headers)
  const inOpts = (url: string): string[] => {
    const a = ['-protocol_whitelist', WHITELIST]
    if (headers) a.push('-headers', headers)
    a.push('-i', url)
    return a
  }

  let duration: number | null = null
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error']
  let bsf = false

  if (task.kind === 'dash') {
    const [text, probe] = await Promise.all([
      fetchText(task.url, task.headers, signal),
      probeMedia(bins.ffprobe, task.url, { headers: task.headers, signal })
    ])
    duration = (text ? mpdDuration(text) : null) ?? (probe.duration > 0 ? probe.duration : null)
    const pick = pickDash(probe.streams, task.quality?.height)
    args.push(...inOpts(task.url))
    if (pick.v !== null) args.push('-map', `0:${pick.v}`)
    else args.push('-map', '0:v?')
    if (pick.a !== null) args.push('-map', `0:${pick.a}`)
  } else {
    const videoInput = task.quality?.videoUrl ?? task.url
    const audioUrl = task.quality?.audioUrl
    const text = await fetchText(videoInput, task.headers, signal)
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
    args.push(...inOpts(videoInput))
    if (audioUrl) {
      args.push(...inOpts(audioUrl), '-map', '0:v:0?', '-map', '1:a:0')
    } else {
      args.push('-map', '0:v:0?', '-map', '0:a?')
    }
  }

  args.push('-c', 'copy')
  if (bsf) args.push('-bsf:a', 'aac_adtstoasc')
  args.push('-progress', 'pipe:1', '-nostats', '-f', 'mp4', outPath)

  await new Promise<void>((resolve, reject) => {
    const child = spawn(bins.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const meter = new SpeedMeter()
    let err = ''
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
    child.stderr.setEncoding('utf8').on('data', (c: string) => (err = tail(err + c, 4000)))
    child.on('error', (e) => settle(new OqimError(ErrorCode.FFMPEG_FAIL, spawnFailMessage(e))))
    child.on('close', (code) => {
      if (signal.aborted) return settle(abortError())
      if (code !== 0) return settle(mapStderr(err || `ffmpeg exit ${code}`))
      settle()
    })
    if (signal.aborted) onAbort()
  })
}

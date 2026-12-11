import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rename, rm, statfs } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { ErrorCode, OqimError } from '../../shared/errors'
import type { Bins } from './types'

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export function sanitizeName(s: string): string {
  let n = String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
  n = n.replace(/\s+/g, ' ').trim()
  n = n.replace(/[. ]+$/g, '')
  if (n.length > 150) n = n.slice(0, 150).replace(/[. ]+$/g, '')
  if (!n) return 'video'
  // Zaxiralangan nom (kengaytmasi bilan ham: "con.txt")
  if (RESERVED.test(n.split('.')[0].trim())) n = '_' + n
  return n
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function buildOutputPath(
  dir: string,
  template: string,
  ctx: { pageUrl: string; title: string; date?: Date }
): string {
  let host = ''
  try {
    host = new URL(ctx.pageUrl).hostname.replace(/^www\./i, '')
  } catch {
    host = ''
  }
  const d = ctx.date ?? new Date()
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const expanded = template
    .replace(/\{sayt\}/g, host)
    .replace(/\{sarlavha\}/g, ctx.title)
    .replace(/\{sana\}/g, date)
  const base = sanitizeName(expanded.replace(/\.(webm|mp4|m4v|mkv|mov|m3u8|mpd|ts)$/i, ''))
  let candidate = join(dir, `${base}.mp4`)
  for (let i = 1; existsSync(candidate) || existsSync(candidate + '.part'); i++) {
    candidate = join(dir, `${base} (${i}).mp4`)
  }
  return candidate
}

export async function ensureFreeSpace(dir: string, bytesNeeded: number): Promise<void> {
  let free: number
  try {
    let p = resolve(dir)
    while (!existsSync(p)) {
      const up = dirname(p)
      if (up === p) break
      p = up
    }
    const st = await statfs(p)
    free = Number(st.bavail) * Number(st.bsize)
  } catch {
    return
  }
  if (free < bytesNeeded * 1.05 + 50 * 1024 * 1024) throw new OqimError(ErrorCode.DISK_FULL)
}

export function ffHeaders(h: Record<string, string>): string {
  const drop = new Set(['range', 'host', 'content-length', 'accept-encoding'])
  let out = ''
  for (const [k, v] of Object.entries(h ?? {})) {
    if (drop.has(k.toLowerCase())) continue
    const val = String(v).replace(/[\r\n]+/g, ' ')
    const key = k.replace(/[\r\n:]+/g, '')
    if (!key) continue
    out += `${key}: ${val}\r\n`
  }
  return out
}

export function killTree(pid: number): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      const root = process.env.SystemRoot ?? 'C:\\Windows'
      const p = spawn(join(root, 'System32', 'taskkill.exe'), ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      p.on('error', () => {})
    } else {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        process.kill(pid, 'SIGKILL')
      }
    }
  } catch {
    /* jarayon allaqachon tugagan */
  }
}

/** spawn xatosi: OS bloklagan bo'lsa (EACCES/EPERM/UNKNOWN) aniq xabar. */
export function spawnFailMessage(e: Error): string {
  const c = (e as { code?: string }).code
  if (c === 'EACCES' || c === 'EPERM' || c === 'UNKNOWN') return `The OS blocked the program from running (${c}): ${e.message}`
  return e.message
}

export function abortError(): Error {
  return new DOMException('Aborted', 'AbortError')
}

export function tail(s: string, n = 400): string {
  const t = s.trim()
  return t.length > n ? t.slice(-n) : t
}

export interface ProbeStream {
  index: number
  type: string
  codec: string
  width: number | null
  height: number | null
  bitRate: number | null
}

export interface ProbeResult {
  duration: number
  hasVideo: boolean
  hasAudio: boolean
  width: number | null
  height: number | null
  streams: ProbeStream[]
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export function probeMedia(
  ffprobe: string,
  input: string,
  opts: { headers?: Record<string, string>; signal?: AbortSignal } = {}
): Promise<ProbeResult> {
  return new Promise((res, rej) => {
    if (opts.signal?.aborted) return rej(abortError())
    const args = ['-v', 'error', '-show_streams', '-show_format', '-of', 'json']
    if (/^https?:\/\//i.test(input)) {
      args.push('-protocol_whitelist', 'file,http,https,tcp,tls,crypto')
      const h = ffHeaders(opts.headers ?? {})
      if (h) args.push('-headers', h)
    }
    args.push('-i', input)
    const child = spawn(ffprobe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    let done = false
    const finish = (fn: () => void): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = (): void => {
      if (child.pid) killTree(child.pid)
      finish(() => rej(abortError()))
    }
    const timer = setTimeout(() => {
      if (child.pid) killTree(child.pid)
      finish(() => rej(new OqimError(ErrorCode.FFMPEG_FAIL, 'ffprobe timeout')))
    }, 60_000)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8').on('data', (c: string) => (out += c))
    child.stderr.setEncoding('utf8').on('data', (c: string) => (err = tail(err + c, 2000)))
    child.on('error', (e) => finish(() => rej(new OqimError(ErrorCode.FFMPEG_FAIL, spawnFailMessage(e)))))
    child.on('close', (code) =>
      finish(() => {
        if (opts.signal?.aborted) return rej(abortError())
        if (code !== 0) return rej(new OqimError(ErrorCode.FFMPEG_FAIL, tail(err) || `ffprobe exit ${code}`))
        try {
          const j = JSON.parse(out) as {
            streams?: Array<Record<string, unknown>>
            format?: Record<string, unknown>
          }
          const streams: ProbeStream[] = (j.streams ?? []).map((s, i) => ({
            index: num(s.index) ?? i,
            type: String(s.codec_type ?? ''),
            codec: String(s.codec_name ?? ''),
            width: num(s.width),
            height: num(s.height),
            bitRate: num(s.bit_rate)
          }))
          let duration = num(j.format?.duration) ?? 0
          if (!(duration > 0)) {
            duration = Math.max(0, ...(j.streams ?? []).map((s) => num(s.duration) ?? 0))
          }
          const v = streams.filter((s) => s.type === 'video')
          const first = v[0]
          res({
            duration,
            hasVideo: v.length > 0,
            hasAudio: streams.some((s) => s.type === 'audio'),
            width: first?.width ?? null,
            height: first?.height ?? null,
            streams
          })
        } catch (e) {
          rej(new OqimError(ErrorCode.FFMPEG_FAIL, `ffprobe parse: ${(e as Error).message}`))
        }
      })
    )
  })
}

/** `out_time_us=` / `out_time_ms=` (mikrosekund) qatorlaridan soniya. */
export function parseProgressLine(line: string): number | null {
  const m = /^out_time_(?:us|ms)=(-?\d+)/.exec(line)
  if (!m) return null
  const v = Number(m[1])
  return Number.isFinite(v) && v >= 0 ? v / 1e6 : null
}

export async function finalizeMedia(opts: {
  bins: Bins
  partPath: string
  finalPath: string
  signal?: AbortSignal
  onProgress?: (p: number | null) => void
}): Promise<{ duration: number; width: number | null; height: number | null }> {
  const { bins, partPath, finalPath, signal, onProgress } = opts
  const tmp = `${finalPath}.tmp`
  if (signal?.aborted) throw abortError()

  let srcDuration = 0
  try {
    srcDuration = (await probeMedia(bins.ffprobe, partPath, { signal })).duration
  } catch (e) {
    if (signal?.aborted) throw e
    // Probe muvaffaqiyatsiz — ffmpeg o'zi xatoni beradi
  }

  const args = [
    '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
    '-i', partPath,
    '-map', '0:v?', '-map', '0:a?',
    '-c', 'copy', '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats',
    '-f', 'mp4', tmp
  ]
  const child = spawn(bins.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  await runChild(child, signal, srcDuration, onProgress, tmp)

  let info: ProbeResult
  try {
    info = await probeMedia(bins.ffprobe, tmp, { signal })
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
  if (!info.hasVideo || !(info.duration > 0)) {
    await rm(tmp, { force: true })
    throw new OqimError(ErrorCode.FFMPEG_FAIL, !info.hasVideo ? 'No video stream in output' : 'Output duration is zero')
  }
  await rename(tmp, finalPath)
  await rm(partPath, { force: true })
  onProgress?.(1)
  return { duration: info.duration, width: info.width, height: info.height }
}

function runChild(
  child: ChildProcess,
  signal: AbortSignal | undefined,
  duration: number,
  onProgress: ((p: number | null) => void) | undefined,
  tmp: string
): Promise<void> {
  return new Promise((res, rej) => {
    let err = ''
    let buf = ''
    let settled = false
    const cleanup = (): void => signal?.removeEventListener('abort', onAbort)
    const fail = (e: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      void rm(tmp, { force: true }).finally(() => rej(e))
    }
    const onAbort = (): void => {
      if (child.pid) killTree(child.pid)
      // 'close' kelganda abortError tashlanadi
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.setEncoding('utf8').on('data', (c: string) => {
      buf += c
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        const s = parseProgressLine(line)
        if (s !== null && onProgress) onProgress(duration > 0 ? Math.min(1, s / duration) : null)
      }
    })
    child.stderr?.setEncoding('utf8').on('data', (c: string) => (err = tail(err + c, 2000)))
    child.on('error', (e) => fail(new OqimError(ErrorCode.FFMPEG_FAIL, spawnFailMessage(e))))
    child.on('close', (code) => {
      if (settled) return
      if (signal?.aborted) return fail(abortError())
      if (code !== 0) return fail(new OqimError(ErrorCode.FFMPEG_FAIL, tail(err) || `ffmpeg exit ${code}`))
      settled = true
      cleanup()
      res()
    })
    if (signal?.aborted) onAbort()
  })
}

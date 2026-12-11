import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app } from 'electron'
import { ErrorCode, OqimError } from '../../shared/errors'
import type { BinaryProgressEvent, EngineInfo, EngineMode } from '../../shared/download'
import type { Bins } from '../download/types'
import { probeEngine } from './probe'
import { downloadRanged, isAbort, mapError, removePartial } from '../download/ranged'

type OnProgress = (e: BinaryProgressEvent) => void

const WIN = process.platform === 'win32'
const EXE = WIN ? '.exe' : ''

const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
const YTDLP_SUMS_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS'
const FFMPEG_ZIP = 'ffmpeg-master-latest-win64-lgpl.zip'
const FFMPEG_URL = `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${FFMPEG_ZIP}`
const FFMPEG_SUMS_URL = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256'

const CONNECTIONS = 8
const VERIFY_TIMEOUT_MS = 10_000

export function binDir(): string {
  return process.env.OQIM_BIN_DIR || join(app.getPath('userData'), 'bin')
}

export function binPaths(): Bins {
  const d = binDir()
  return { ytdlp: join(d, `yt-dlp${EXE}`), ffmpeg: join(d, `ffmpeg${EXE}`), ffprobe: join(d, `ffprobe${EXE}`) }
}

/** Windows'da yangi .exe'ni antivirus bir zum band qilishi mumkin — qayta urinib o'chiramiz. */
const rmBin = (p: string): Promise<void> => rm(p, { force: true, maxRetries: 8, retryDelay: 400 })

/** Yangi yuklangan binar uchun: sovuq ishga tushish (antivirus skani) sekin bo'lishi mumkin. */
const FRESH_TIMEOUT_MS = 45_000

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )

export async function binariesReady(): Promise<boolean> {
  const b = binPaths()
  const r = await Promise.all([exists(b.ytdlp), exists(b.ffmpeg), exists(b.ffprobe)])
  return r.every(Boolean)
}

/** Binarni to'liq yo'l bilan ishga tushirib tekshiradi: exit 0 va bo'sh bo'lmagan stdout. */
export function verifyBinary(path: string, args: string[], timeoutMs = VERIFY_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = execFile(path, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout) => {
        resolve(!err && String(stdout).trim().length > 0)
      })
      child.stdin?.end()
    } catch {
      resolve(false)
    }
  })
}

function env(name: string, fallback: string): string {
  return process.env[name] || fallback
}

async function fetchSums(url: string, signal?: AbortSignal): Promise<Map<string, string>> {
  let text: string
  try {
    const res = await fetch(url, { redirect: 'follow', signal })
    if (!res.ok) throw new OqimError(ErrorCode.SITE_UNSUPPORTED, `Checksum file HTTP ${res.status}`)
    text = await res.text()
  } catch (e) {
    throw mapError(e)
  }
  const map = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line)
    if (m) map.set(basename(m[2]), m[1].toLowerCase())
  }
  return map
}

async function sha256(path: string, onBytes: (n: number) => void): Promise<string> {
  const h = createHash('sha256')
  let n = 0
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    h.update(chunk)
    n += chunk.length
    onBytes(n)
  }
  return h.digest('hex')
}

/** URL'ni `dest`ga yuklaydi va SHA-256'ni tekshiradi. Xatoda dest tozalanadi. */
async function downloadVerified(
  name: BinaryProgressEvent['name'],
  url: string,
  sumsUrl: string,
  sumName: string,
  dest: string,
  failCode: ErrorCode,
  onProgress: OnProgress | undefined,
  signal: AbortSignal
): Promise<void> {
  const sums = await fetchSums(sumsUrl, signal)
  const expected = sums.get(sumName)
  if (!expected) throw new OqimError(failCode, `No checksum for ${sumName}`)
  try {
    await removePartial(dest)
    await downloadRanged({
      url,
      headers: {},
      dest,
      connections: CONNECTIONS,
      signal,
      onProgress: (p) => onProgress?.({ name, phase: 'download', received: p.bytesDone, total: p.totalBytes })
    })
    const size = (await stat(dest)).size
    onProgress?.({ name, phase: 'verify', received: 0, total: size })
    const actual = await sha256(dest, (n) => onProgress?.({ name, phase: 'verify', received: n, total: size }))
    if (actual !== expected) throw new OqimError(failCode, `Checksum mismatch for ${sumName}`)
    await rm(`${dest}.json`, { force: true })
  } catch (e) {
    await removePartial(dest).catch(() => undefined)
    throw mapError(e)
  }
}

async function findFile(root: string, file: string): Promise<string | null> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  for (const e of entries) {
    if (e.isFile() && e.name.toLowerCase() === file) return join(e.parentPath, e.name)
  }
  return null
}

function tarPath(): string {
  return WIN ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
}

function extractZip(zip: string, dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(tarPath(), ['-xf', zip, '-C', dir], { windowsHide: true, timeout: 120_000 }, (err, _o, stderr) => {
      if (err) reject(new OqimError(ErrorCode.FFMPEG_FAIL, `Extract failed: ${String(stderr || err.message).slice(0, 200)}`))
      else resolve()
    })
  })
}

async function ensureYtdlp(dir: string, bins: Bins, onProgress: OnProgress | undefined, signal: AbortSignal): Promise<void> {
  const name = 'yt-dlp'
  if (await exists(bins.ytdlp)) {
    onProgress?.({ name, phase: 'verify', received: 0, total: null })
    if (await verifyBinary(bins.ytdlp, ['--version'])) return
    await rmBin(bins.ytdlp)
  }
  const tmp = join(dir, `yt-dlp${EXE}.download`)
  await downloadVerified(
    name,
    env('OQIM_YTDLP_URL', YTDLP_URL),
    env('OQIM_YTDLP_SUMS_URL', YTDLP_SUMS_URL),
    'yt-dlp.exe',
    tmp,
    ErrorCode.SITE_UNSUPPORTED,
    onProgress,
    signal
  )
  try {
    await rename(tmp, bins.ytdlp)
  } catch (e) {
    await rm(tmp, { force: true })
    throw mapError(e)
  }
  if (!(await verifyBinary(bins.ytdlp, ['--version'], FRESH_TIMEOUT_MS))) {
    await rmBin(bins.ytdlp)
    throw new OqimError(ErrorCode.SITE_UNSUPPORTED, 'Downloaded yt-dlp does not run')
  }
}

/** ffmpeg+ffprobe arxivini yuklab, ochib, joyiga qo'yadi (tekshirmaydi). */
async function fetchFfmpeg(dir: string, bins: Bins, onProgress: OnProgress | undefined, signal: AbortSignal): Promise<void> {
  await rmBin(bins.ffmpeg)
  await rmBin(bins.ffprobe)

  const zip = join(dir, 'ffmpeg.zip.download')
  const tmpDir = join(dir, `.extract-${randomBytes(4).toString('hex')}`)
  try {
    await downloadVerified(
      'ffmpeg',
      env('OQIM_FFMPEG_URL', FFMPEG_URL),
      env('OQIM_FFMPEG_SUMS_URL', FFMPEG_SUMS_URL),
      FFMPEG_ZIP,
      zip,
      ErrorCode.FFMPEG_FAIL,
      onProgress,
      signal
    )
    onProgress?.({ name: 'ffmpeg', phase: 'extract', received: 0, total: null })
    await mkdir(tmpDir, { recursive: true })
    await extractZip(zip, tmpDir)
    for (const [name, file, dest] of [
      ['ffmpeg', `ffmpeg${EXE}`, bins.ffmpeg],
      ['ffprobe', `ffprobe${EXE}`, bins.ffprobe]
    ] as const) {
      const found = await findFile(tmpDir, file)
      if (!found) throw new OqimError(ErrorCode.FFMPEG_FAIL, `${file} missing in archive`)
      try {
        await rename(found, dest)
      } catch (e) {
        throw mapError(e)
      }
      onProgress?.({ name, phase: 'extract', received: 1, total: 1 })
    }
  } catch (e) {
    await rmBin(bins.ffmpeg).catch(() => undefined)
    await rmBin(bins.ffprobe).catch(() => undefined)
    throw e
  } finally {
    await rm(zip, { force: true }).catch(() => undefined)
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function ensureFfmpeg(dir: string, bins: Bins, onProgress: OnProgress | undefined, signal: AbortSignal): Promise<void> {
  const pair = { ffmpeg: bins.ffmpeg, ffprobe: bins.ffprobe }
  if ((await exists(bins.ffmpeg)) && (await exists(bins.ffprobe))) {
    onProgress?.({ name: 'ffmpeg', phase: 'verify', received: 0, total: null })
    // 'blocked' (masalan Application Control): qayta yuklanmaydi, zaxira rejim (engine.json).
    // 'corrupted': fayllar o'chirilib BIR marta qayta yuklanadi; yana buzilgan bo'lsa 'blocked' bo'ladi.
    await probeEngine(pair, { repair: () => fetchFfmpeg(dir, bins, onProgress, signal) })
    return
  }
  await fetchFfmpeg(dir, bins, onProgress, signal)
  // Yangi yuklangan ffmpeg ishlamasa xato emas: zaxira rejimga o'tiladi (engine.json); buzilgan bo'lsa darhol 'blocked'
  await probeEngine(pair, { timeoutMs: FRESH_TIMEOUT_MS, repair: async () => undefined })
}

export interface EnsureOptions {
  /** 'js' — ffmpeg/ffprobe umuman yuklanmaydi va chaqirilmaydi. */
  engineMode?: EngineMode
}

/** "Qayta tekshirish": ffmpeg'ni qo'lda majburan qayta yuklab, qayta tekshiradi (bloklangan bo'lsa ham). */
export async function recheckEngine(onProgress?: OnProgress, signal?: AbortSignal): Promise<EngineInfo> {
  await inflight?.catch(() => undefined)
  const dir = binDir()
  const bins = binPaths()
  await mkdir(dir, { recursive: true })
  await fetchFfmpeg(dir, bins, onProgress, signal ?? new AbortController().signal)
  return probeEngine({ ffmpeg: bins.ffmpeg, ffprobe: bins.ffprobe }, { timeoutMs: FRESH_TIMEOUT_MS, repair: async () => undefined })
}

let inflight: Promise<Bins> | null = null

let inflightMode: EngineMode = 'auto'

export function ensureBinaries(onProgress?: OnProgress, signal?: AbortSignal, opts: EnsureOptions = {}): Promise<Bins> {
  const mode = opts.engineMode ?? 'auto'
  if (inflight && inflightMode === mode) return inflight
  const p = (async (): Promise<Bins> => {
    const sig = signal ?? new AbortController().signal
    const dir = binDir()
    const bins = binPaths()
    try {
      await mkdir(dir, { recursive: true })
      await ensureYtdlp(dir, bins, onProgress, sig)
      if (mode !== 'js') await ensureFfmpeg(dir, bins, onProgress, sig)
      return bins
    } catch (e) {
      const m = mapError(e)
      if (isAbort(m) || m instanceof OqimError) throw m
      throw new OqimError(ErrorCode.SITE_UNSUPPORTED, m instanceof Error ? m.message : String(m))
    }
  })()
  inflight = p
  inflightMode = mode
  const reset = (): void => {
    if (inflight === p) inflight = null
  }
  p.then(reset, reset)
  return p
}

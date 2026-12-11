import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EngineInfo, EngineState } from '../../shared/download'

const DEFAULT_TIMEOUT_MS = 10_000

/** userData/engine.json (yoki OQIM_ENGINE_FILE). 'electron' faqat kerak bo'lganda yuklanadi. */
export function engineFile(): string {
  if (process.env.OQIM_ENGINE_FILE) return process.env.OQIM_ENGINE_FILE
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron')
  return join(app.getPath('userData'), 'engine.json')
}

export interface ProbeOptions {
  file?: string
  timeoutMs?: number
  /** FAQAT testlar uchun: `-version` o'rniga berilgan argumentlar (massiv yoki har safar chaqiriladigan funksiya). */
  argsOverride?: { ffmpeg?: Args; ffprobe?: Args }
  /**
   * 'corrupted' topilsa: fayllarni o'chirib qayta yuklaydi (bir marta), so'ng qayta tekshiradi.
   * Ikkinchi marta ham buzilgan bo'lsa holat 'blocked' ga o'tadi (engine 'js').
   */
  repair?: () => Promise<void>
}
type Args = string[] | (() => string[])

interface One {
  state: EngineState
  detail: string | null
}

/** Windows chiqish kodlari (unsigned). */
const BLOCKED_CODES = new Set([216, 2147943404 /* -2147023892 */, 3221225588])
const BLOCKED_TEXT = /blocked by (?:the )?(?:policy|administrator)|application control|device guard|applocker|smart ?screen|group policy|software restriction/i
const CORRUPT_ERR = /EFTYPE|ENOEXEC|not a valid win32|bad image|%1 is not/i

/** Chiqish natijasidan holatni aniqlaydi (sof funksiya — testlanadi). */
export function classifyProbe(r: { code: number | null; out: string; err: string; marker: string }): One {
  const code = r.code === null ? null : r.code >>> 0
  const text = `${r.err}\n${r.out}`
  const msg = r.err.trim() || r.out.trim().slice(0, 200)
  const detail = `${r.marker} exit ${r.code}${msg ? ': ' + msg : ''}`
  if (code === 0 && r.out.toLowerCase().includes(`${r.marker} version`)) return { state: 'ok', detail: null }
  if ((code !== null && BLOCKED_CODES.has(code)) || BLOCKED_TEXT.test(text)) return { state: 'blocked', detail }
  // CORRUPT_CODES (DLL/yaroqsiz tasvir) yoki chiqishda "<marker> version" yo'q va to'siq belgilari ham yo'q
  return { state: 'corrupted', detail }
}

/**
 * Spawn xatosi (UNKNOWN/EACCES) OS to'sig'ida ham, yaroqsiz faylda ham bir xil chiqadi. Faylning o'zini ko'ramiz:
 * Windows'da 'MZ' sarlavhasi yo'q yoki juda kichik (haqiqiy ffmpeg o'nlab MB) — buzilgan.
 */
function fileLooksBroken(bin: string): boolean {
  try {
    if (statSync(bin).size < 1_000_000) return true
    if (process.platform !== 'win32') return false
    const fd = openSync(bin, 'r')
    try {
      const b = Buffer.alloc(2)
      readSync(fd, b, 0, 2, 0)
      return !(b[0] === 0x4d && b[1] === 0x5a)
    } finally {
      closeSync(fd)
    }
  } catch {
    return false
  }
}

function probeOne(bin: string, marker: string, args: string[], timeoutMs: number): Promise<One> {
  return new Promise((resolve) => {
    if (process.env.OQIM_SIMULATE_BLOCKED === '1') {
      resolve(existsSync(bin) ? { state: 'blocked', detail: 'simulated block' } : { state: 'missing', detail: 'not found' })
      return
    }
    let done = false
    let out = ''
    let err = ''
    const finish = (r: One): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    let child: ReturnType<typeof spawn>
    const spawnFail = (e: Error): One => {
      const c = (e as { code?: string }).code
      if (c === 'ENOENT') return { state: 'missing', detail: 'not found' }
      const detail = `${c ? c + ': ' : ''}${e.message}`
      // Yaroqsiz formatdagi fayl — buzilgan; qolgan spawn xatolari (EACCES, EPERM, UNKNOWN...) — OS to'sig'i
      const corrupt = !BLOCKED_TEXT.test(detail) && (CORRUPT_ERR.test(detail) || fileLooksBroken(bin))
      return { state: corrupt ? 'corrupted' : 'blocked', detail }
    }
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      return resolve(spawnFail(e as Error))
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish({ state: 'blocked', detail: `${marker} did not respond within ${timeoutMs} ms` })
    }, timeoutMs)
    child.stdin?.on('error', () => {})
    child.stdin?.end()
    child.stdout?.setEncoding('utf8').on('data', (c: string) => (out = (out + c).slice(0, 8192)))
    child.stderr?.setEncoding('utf8').on('data', (c: string) => (err = (err + c).slice(-1000)))
    child.on('error', (e: Error) => finish(spawnFail(e)))
    child.on('close', (code) => finish(classifyProbe({ code, out, err, marker })))
  })
}

const argv = (a: Args | undefined): string[] => (typeof a === 'function' ? a() : (a ?? ['-version']))

async function probeBoth(bins: { ffmpeg: string; ffprobe: string }, opts: ProbeOptions, timeoutMs: number): Promise<[One, One]> {
  return Promise.all([
    probeOne(bins.ffmpeg, 'ffmpeg', argv(opts.argsOverride?.ffmpeg), timeoutMs),
    probeOne(bins.ffprobe, 'ffprobe', argv(opts.argsOverride?.ffprobe), timeoutMs)
  ])
}

export async function probeEngine(bins: { ffmpeg: string; ffprobe: string }, opts: ProbeOptions = {}): Promise<EngineInfo> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let [a, b] = await probeBoth(bins, opts, timeoutMs)
  const bad = (x: One): boolean => x.state === 'corrupted'
  if (opts.repair && (bad(a) || bad(b))) {
    await opts.repair().catch(() => undefined)
    ;[a, b] = await probeBoth(bins, opts, timeoutMs)
    // Qayta yuklangandan keyin ham buzilgan — endi OS to'sig'i deb hisoblaymiz va qayta yuklamaymiz
    if (bad(a)) a = { state: 'blocked', detail: `corrupted after re-download: ${a.detail ?? ''}` }
    if (bad(b)) b = { state: 'blocked', detail: `corrupted after re-download: ${b.detail ?? ''}` }
  }
  const unusable = (x: One): boolean => x.state === 'blocked' || x.state === 'corrupted'
  const first = [a, b].find(unusable) ?? [a, b].find((x) => x.state === 'missing')
  const info: EngineInfo = {
    remuxEngine: unusable(a) || unusable(b) ? 'js' : 'ffmpeg',
    ffmpeg: a.state,
    ffprobe: b.state,
    detail: first?.detail ?? null,
    checkedAt: Date.now()
  }
  const file = opts.file ?? engineFile()
  try {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(info), 'utf8')
    try {
      await rename(tmp, file)
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
  } catch {
    /* saqlash muvaffaqiyatsiz — natija baribir qaytariladi */
  }
  return info
}

export function readEngineInfo(file?: string): EngineInfo | null {
  try {
    const j = JSON.parse(readFileSync(file ?? engineFile(), 'utf8')) as Partial<EngineInfo>
    const st = (v: unknown): v is EngineState => v === 'ok' || v === 'blocked' || v === 'missing' || v === 'corrupted'
    if ((j.remuxEngine !== 'ffmpeg' && j.remuxEngine !== 'js') || !st(j.ffmpeg) || !st(j.ffprobe)) return null
    return {
      remuxEngine: j.remuxEngine,
      ffmpeg: j.ffmpeg,
      ffprobe: j.ffprobe,
      detail: typeof j.detail === 'string' ? j.detail : null,
      checkedAt: typeof j.checkedAt === 'number' ? j.checkedAt : 0
    }
  } catch {
    return null
  }
}

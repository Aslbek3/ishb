import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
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
  /** FAQAT testlar uchun: `-version` o'rniga berilgan argumentlar (masalan process.execPath + ['-e', ...]). */
  argsOverride?: { ffmpeg?: string[]; ffprobe?: string[] }
}

interface One {
  state: EngineState
  detail: string | null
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
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      const c = (e as { code?: string }).code
      return resolve(c === 'ENOENT' ? { state: 'missing', detail: 'not found' } : { state: 'blocked', detail: (e as Error).message })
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
    child.on('error', (e: Error) => {
      const c = (e as { code?: string }).code
      if (c === 'ENOENT') return finish({ state: 'missing', detail: 'not found' })
      finish({ state: 'blocked', detail: `${c ? c + ': ' : ''}${e.message}` })
    })
    child.on('close', (code) => {
      if (code === 0 && out.toLowerCase().includes(`${marker} version`)) return finish({ state: 'ok', detail: null })
      const msg = err.trim() || out.trim().slice(0, 200)
      finish({ state: 'blocked', detail: `${marker} exit ${code}${msg ? ': ' + msg : ''}` })
    })
  })
}

export async function probeEngine(bins: { ffmpeg: string; ffprobe: string }, opts: ProbeOptions = {}): Promise<EngineInfo> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const [a, b] = await Promise.all([
    probeOne(bins.ffmpeg, 'ffmpeg', opts.argsOverride?.ffmpeg ?? ['-version'], timeoutMs),
    probeOne(bins.ffprobe, 'ffprobe', opts.argsOverride?.ffprobe ?? ['-version'], timeoutMs)
  ])
  const blocked = a.state === 'blocked' || b.state === 'blocked'
  const first = [a, b].find((x) => x.state === 'blocked') ?? [a, b].find((x) => x.state === 'missing')
  const info: EngineInfo = {
    remuxEngine: blocked ? 'js' : 'ffmpeg',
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
    const st = (v: unknown): v is EngineState => v === 'ok' || v === 'blocked' || v === 'missing'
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

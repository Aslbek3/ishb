import { open, readFile, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { ErrorCode, OqimError } from '../../shared/errors'
import { DOWNLOAD_CONNECTIONS } from '../../shared/download'
import { SpeedMeter } from './speed'
import type { ProgressInfo } from './types'

export interface RangedOptions {
  url: string
  /** Ushlangan sarlavhalar aynan qayta yuboriladi (Range'dan tashqari). */
  headers: Record<string, string>
  /** `.part` fayl; yonida `<dest>.json` holat fayli saqlanadi. */
  dest: string
  connections?: number
  chunkSize?: number
  signal: AbortSignal
  onProgress?: (p: ProgressInfo) => void
  /** Hajm aniqlangach (fayl ajratilishidan oldin) chaqiriladi — bo'sh joyni tekshirish uchun. */
  onProbe?: (total: number | null) => void | Promise<void>
}

export interface RangedResult {
  total: number | null
  bytes: number
}

interface State {
  url: string
  total: number
  chunkSize: number
  done: number[]
}

const NET_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT'
])

export function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || (e as { code?: string }).code === 'ABORT_ERR')
}

/** Xatoni OqimError'ga aylantiradi (AbortError o'zgarishsiz qaytadi). */
export function mapError(e: unknown): unknown {
  if (e instanceof OqimError || isAbort(e)) return e
  const err = e as { code?: string; cause?: { code?: string }; message?: string }
  const code = err.code ?? err.cause?.code
  if (code === 'ENOSPC') return new OqimError(ErrorCode.DISK_FULL, err.message)
  if (code && NET_CODES.has(code)) return new OqimError(ErrorCode.NO_INTERNET, err.message)
  if (err.message === 'fetch failed') return new OqimError(ErrorCode.NO_INTERNET, err.message)
  return e
}

function httpError(status: number): OqimError {
  if (status === 410) return new OqimError(ErrorCode.TOKEN_EXPIRED, `HTTP ${status}`)
  if (status === 401) return new OqimError(ErrorCode.HTTP_401, `HTTP ${status}`)
  if (status === 403) return new OqimError(ErrorCode.HTTP_403, `HTTP ${status}`)
  if (status === 404) return new OqimError(ErrorCode.HTTP_404, `HTTP ${status}`)
  if (status >= 500 && status <= 599) return new OqimError(ErrorCode.HTTP_5XX, `HTTP ${status}`)
  return new OqimError(ErrorCode.SITE_UNSUPPORTED, `HTTP ${status}`)
}

function reqHeaders(h: Record<string, string>, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(h)) if (!/^(range|accept-encoding|host|content-length)$/i.test(k)) out[k] = v
  out['accept-encoding'] = 'identity'
  return { ...out, ...extra }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new DOMException('aborted', 'AbortError'))
      },
      { once: true }
    )
  })

async function probe(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<{ total: number | null; ranges: boolean }> {
  const ac = new AbortController()
  const onAbort = (): void => ac.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetch(url, { headers: reqHeaders(headers, { range: 'bytes=0-0' }), signal: ac.signal, redirect: 'follow' })
    void res.body?.cancel().catch(() => undefined)
    if (res.status === 206) {
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '')
      return { total: m ? Number(m[1]) : null, ranges: !!m }
    }
    if (res.status === 200) {
      const len = Number(res.headers.get('content-length'))
      return { total: Number.isFinite(len) && len > 0 ? len : null, ranges: false }
    }
    throw httpError(res.status)
  } finally {
    signal.removeEventListener('abort', onAbort)
    ac.abort()
  }
}

export async function downloadRanged(opts: RangedOptions): Promise<RangedResult> {
  const { url, headers, dest, signal } = opts
  try {
    const info = await probe(url, headers, signal)
    await opts.onProbe?.(info.total)
    if (!info.ranges || !info.total) return await singleStream(opts, info.total)
    return await chunked(opts, info.total)
  } catch (e) {
    throw mapError(e)
  } finally {
    void dest
  }
}

async function singleStream(opts: RangedOptions, total: number | null): Promise<RangedResult> {
  const res = await fetch(opts.url, { headers: reqHeaders(opts.headers), signal: opts.signal, redirect: 'follow' })
  if (!res.ok || !res.body) throw httpError(res.status)
  const len = Number(res.headers.get('content-length'))
  const size = total ?? (Number.isFinite(len) && len > 0 ? len : null)
  const fh = await open(opts.dest, 'w')
  const meter = new SpeedMeter()
  let bytes = 0
  let last = 0
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      await fh.write(chunk)
      bytes += chunk.length
      const now = Date.now()
      if (now - last > 200) {
        last = now
        opts.onProgress?.({ bytesDone: bytes, totalBytes: size, progress: size ? Math.min(1, bytes / size) : null, speed: meter.push(bytes) })
      }
    }
  } finally {
    // fsync + close: holat o'zgarishidan (va validatsiyadan) oldin fayl to'liq diskka yozilgan bo'ladi
    await fh.sync().catch(() => undefined)
    await fh.close()
  }
  opts.onProgress?.({ bytesDone: bytes, totalBytes: size, progress: size ? 1 : null, speed: 0 })
  return { total: size, bytes }
}

async function loadState(path: string, total: number, chunkSize: number): Promise<State | null> {
  try {
    const s = JSON.parse(await readFile(path, 'utf8')) as State
    if (s.total === total && s.chunkSize === chunkSize && Array.isArray(s.done)) return s
  } catch {
    /* holat yo'q yoki buzilgan */
  }
  return null
}

async function chunked(opts: RangedOptions, total: number): Promise<RangedResult> {
  // 16 ulanishni band qilish uchun bo'laklar mayda (256KB..8MB), ular dinamik taqsimlanadi
  const chunkSize =
    opts.chunkSize ?? Math.min(8 << 20, Math.max(256 << 10, Math.ceil(total / ((opts.connections ?? DOWNLOAD_CONNECTIONS) * 4))))
  const count = Math.ceil(total / chunkSize)
  const statePath = `${opts.dest}.json`
  let state = await loadState(statePath, total, chunkSize)
  let fh: FileHandle
  const existing = await stat(opts.dest).catch(() => null)
  if (state && existing && existing.size === total) {
    fh = await open(opts.dest, 'r+')
  } else {
    state = { url: opts.url, total, chunkSize, done: [] }
    fh = await open(opts.dest, 'w+')
    await fh.truncate(total)
  }
  const done = new Set(state.done)
  const sizeOf = (i: number): number => Math.min(chunkSize, total - i * chunkSize)
  let doneBytes = 0
  for (const i of done) doneBytes += sizeOf(i)
  const inflight = new Map<number, number>()
  const meter = new SpeedMeter()
  let lastEmit = 0
  const bytesNow = (): number => doneBytes + [...inflight.values()].reduce((a, b) => a + b, 0)
  const emit = (force = false): void => {
    const now = Date.now()
    if (!force && now - lastEmit < 200) return
    lastEmit = now
    const b = bytesNow()
    opts.onProgress?.({ bytesDone: b, totalBytes: total, progress: Math.min(1, b / total), speed: meter.push(b) })
  }
  let saveTimer: NodeJS.Timeout | null = null
  const save = async (): Promise<void> => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    await writeFile(statePath, JSON.stringify({ url: opts.url, total, chunkSize, done: [...done] }))
  }
  const scheduleSave = (): void => {
    if (!saveTimer) saveTimer = setTimeout(() => void save().catch(() => undefined), 500)
  }

  const pending: number[] = []
  for (let i = 0; i < count; i++) if (!done.has(i)) pending.push(i)
  const inner = new AbortController()
  const onOuter = (): void => inner.abort()
  opts.signal.addEventListener('abort', onOuter, { once: true })
  emit(true)

  const fetchChunk = async (i: number): Promise<void> => {
    const start = i * chunkSize
    const end = start + sizeOf(i) - 1
    const res = await fetch(opts.url, {
      headers: reqHeaders(opts.headers, { range: `bytes=${start}-${end}` }),
      signal: inner.signal,
      redirect: 'follow'
    })
    if (res.status !== 206 || !res.body) {
      void res.body?.cancel().catch(() => undefined)
      throw httpError(res.status === 200 ? 500 : res.status)
    }
    let pos = start
    inflight.set(i, 0)
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      await fh.write(part, 0, part.length, pos)
      pos += part.length
      inflight.set(i, pos - start)
      emit()
    }
    if (pos !== end + 1) throw Object.assign(new Error('short read'), { code: 'ECONNRESET' })
  }

  const worker = async (): Promise<void> => {
    for (;;) {
      const i = pending.shift()
      if (i === undefined) return
      for (let attempt = 0; ; attempt++) {
        try {
          await fetchChunk(i)
          inflight.delete(i)
          done.add(i)
          doneBytes += sizeOf(i)
          scheduleSave()
          emit()
          break
        } catch (e) {
          inflight.delete(i)
          const m = mapError(e)
          if (isAbort(m) || (m instanceof OqimError && ([ErrorCode.TOKEN_EXPIRED, ErrorCode.HTTP_401, ErrorCode.HTTP_403, ErrorCode.HTTP_404] as ErrorCode[]).includes(m.code)) || (m instanceof OqimError && m.code === ErrorCode.DISK_FULL) || attempt >= 3) throw m
          await sleep(400 * 2 ** attempt, inner.signal)
        }
      }
    }
  }

  const n = Math.min(opts.connections ?? DOWNLOAD_CONNECTIONS, Math.max(1, pending.length))
  try {
    await Promise.all(
      Array.from({ length: n }, () =>
        worker().catch((e) => {
          inner.abort()
          throw e
        })
      )
    )
  } catch (e) {
    // birinchi haqiqiy xatoni (abort emas) qaytaramiz
    if (opts.signal.aborted) throw new DOMException('aborted', 'AbortError')
    throw e
  } finally {
    opts.signal.removeEventListener('abort', onOuter)
    await save().catch(() => undefined)
    await fh.sync().catch(() => undefined)
    await fh.close().catch(() => undefined)
  }
  emit(true)
  await rm(statePath, { force: true })
  return { total, bytes: total }
}

/** `.part` va holat faylini o'chiradi. */
export async function removePartial(dest: string): Promise<void> {
  await rm(dest, { force: true })
  await rm(`${dest}.json`, { force: true })
}

export async function moveFile(from: string, to: string): Promise<void> {
  await rename(from, to)
}

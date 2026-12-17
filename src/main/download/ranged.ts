import { open, readFile, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { ErrorCode, OqimError } from '../../shared/errors'
import { DOWNLOAD_CONNECTIONS } from '../../shared/download'
import { SpeedMeter } from './speed'
import { abortableSleep, backoffMs, ConnectionGovernor, isThrottleStatus, parseRetryAfter, type RateLimiter } from './throttle'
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
  /** Umumiy tezlik cheklovi (vazifaning barcha ulanishlari uchun) */
  limiter?: RateLimiter
  /**
   * Sayt cheklov qo'yganda (429/503/403) kutish boshlanganda `waitUntil` (ms) bilan, tugaganda null bilan chaqiriladi.
   * Chaqiruvchi shu orqali holatni ko'rsatadi va 429 da host sovutadi.
   */
  onThrottle?: (info: { status: number; waitUntil: number | null }) => void
  /** Parallel ulanishlar o'zgarganda (testlar/jurnal uchun) */
  onConnections?: (n: number) => void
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
  if (err.message === 'fetch failed' || err.message === 'terminated' || /socket hang up/i.test(err.message ?? '')) return new OqimError(ErrorCode.NO_INTERNET, err.message)
  return e
}

/** HTTP holati bilan xato: 429/503/403 da qayta urinish (kutish) uchun status va Retry-After saqlanadi. */
export class HttpStatusError extends OqimError {
  constructor(
    code: ErrorCode,
    public readonly status: number,
    public readonly retryAfterMs: number | null = null
  ) {
    super(code, `HTTP ${status}`)
  }
}

function httpError(status: number, retryAfter: string | null = null): OqimError {
  const ra = parseRetryAfter(retryAfter)
  if (status === 429) return new HttpStatusError(ErrorCode.HTTP_429, status, ra)
  if (status === 503) return new HttpStatusError(ErrorCode.HTTP_5XX, status, ra)
  if (status === 403) return new HttpStatusError(ErrorCode.HTTP_403, status, ra)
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

const THROTTLE_RETRIES = 6
/** 403 ko'pincha muddati o'tgan token: tez taslim bo'lamiz (fileJob yangi kontekst oladi) */
const FORBIDDEN_RETRIES = 2

/** Throttle xatosi bo'lsa kutadi va true qaytaradi; urinishlar tugagan bo'lsa false (xato qayta tashlanadi). */
async function waitThrottle(
  e: unknown,
  attempt: number,
  signal: AbortSignal,
  notify?: (info: { status: number; waitUntil: number | null }) => void
): Promise<boolean> {
  if (!(e instanceof HttpStatusError) || !(isThrottleStatus(e.status) || e.status === 403)) return false
  if (attempt >= (e.status === 403 ? FORBIDDEN_RETRIES : THROTTLE_RETRIES)) return false
  const ms = backoffMs(attempt, e.retryAfterMs)
  notify?.({ status: e.status, waitUntil: Date.now() + ms })
  try {
    await abortableSleep(ms, signal)
  } finally {
    notify?.({ status: e.status, waitUntil: null })
  }
  return true
}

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
    throw httpError(res.status, res.headers.get('retry-after'))
  } finally {
    signal.removeEventListener('abort', onAbort)
    ac.abort()
  }
}

export async function downloadRanged(opts: RangedOptions): Promise<RangedResult> {
  const { url, headers, dest, signal } = opts
  try {
    let info: { total: number | null; ranges: boolean }
    for (let attempt = 0; ; attempt++) {
      try {
        info = await probe(url, headers, signal)
        break
      } catch (e) {
        if (!(await waitThrottle(e, attempt, signal, opts.onThrottle))) throw e
      }
    }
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
  let res: Response
  for (let attempt = 0; ; attempt++) {
    res = await fetch(opts.url, { headers: reqHeaders(opts.headers), signal: opts.signal, redirect: 'follow' })
    if (res.ok && res.body) break
    void res.body?.cancel().catch(() => undefined)
    const err = httpError(res.status, res.headers.get('retry-after'))
    if (!(await waitThrottle(err, attempt, opts.signal, opts.onThrottle))) throw err
  }
  const len = Number(res.headers.get('content-length'))
  const size = total ?? (Number.isFinite(len) && len > 0 ? len : null)
  const fh = await open(opts.dest, 'w')
  const meter = new SpeedMeter()
  let bytes = 0
  let last = 0
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      await opts.limiter?.take(chunk.length, opts.signal)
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
      throw httpError(res.status === 200 ? 500 : res.status, res.headers.get('retry-after'))
    }
    let pos = start
    inflight.set(i, 0)
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      await opts.limiter?.take(part.length, inner.signal)
      await fh.write(part, 0, part.length, pos)
      pos += part.length
      inflight.set(i, pos - start)
      emit()
    }
    if (pos !== end + 1) throw Object.assign(new Error('short read'), { code: 'ECONNRESET' })
  }

  const maxConn = Math.min(opts.connections ?? DOWNLOAD_CONNECTIONS, Math.max(1, pending.length))
  const gov = new ConnectionGovernor(maxConn)
  // bir vaqtdagi kutayotgan ulanishlar: holat faqat hammasi tugagach tozalanadi
  let waiting = 0
  const notify = (info: { status: number; waitUntil: number | null }): void => {
    if (info.waitUntil === null) {
      if (--waiting <= 0) {
        waiting = 0
        opts.onThrottle?.({ status: info.status, waitUntil: null })
      }
      return
    }
    waiting++
    opts.onThrottle?.(info)
  }

  let holding = 0 // bo'lak ushlab turgan (yuklayotgan yoki kutayotgan) oqimlar
  const worker = async (w: number): Promise<void> => {
    outer: for (;;) {
      // ulanishlar kamaytirilgan bo'lsa, ortiqcha oqimlar navbat kutadi
      // (hech kim bo'lak ushlab turmasa, kutish ma'nosiz: davom etamiz)
      while (w >= gov.allowed && pending.length > 0 && holding > 0) await abortableSleep(200, inner.signal)
      const i = pending.shift()
      if (i === undefined) return
      holding++
      let netAttempt = 0
      for (let throttleAttempt = 0; ; ) {
        try {
          await fetchChunk(i)
          inflight.delete(i)
          done.add(i)
          doneBytes += sizeOf(i)
          holding--
          gov.onSuccess()
          scheduleSave()
          emit()
          break
        } catch (e) {
          inflight.delete(i)
          const m = mapError(e)
          if (isAbort(m)) throw m
          if (m instanceof HttpStatusError && (isThrottleStatus(m.status) || m.status === 403)) {
            const before = gov.allowed
            gov.onThrottle()
            if (gov.allowed !== before) opts.onConnections?.(gov.allowed)
            if (!(await waitThrottle(m, throttleAttempt++, inner.signal, notify))) throw m
            // kutishdan keyin ulanishlar kamaytirilgan bo'lsa, bo'lakni qaytarib, navbat kutamiz
            if (w >= gov.allowed) {
              pending.unshift(i)
              holding--
              continue outer
            }
            continue
          }
          if (m instanceof OqimError && ([ErrorCode.TOKEN_EXPIRED, ErrorCode.HTTP_401, ErrorCode.HTTP_403, ErrorCode.HTTP_404, ErrorCode.HTTP_429, ErrorCode.DISK_FULL] as ErrorCode[]).includes(m.code)) throw m
          if (netAttempt >= 3) throw m
          await abortableSleep(400 * 2 ** netAttempt, inner.signal)
          netAttempt++
        }
      }
    }
  }

  const n = maxConn
  try {
    await Promise.all(
      Array.from({ length: n }, (_, w) =>
        worker(w).catch((e) => {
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

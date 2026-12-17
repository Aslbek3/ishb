// Saytlar cheklovi (429/503/403) va ixtiyoriy tezlik cheklovi uchun sof yordamchilar.

/** `Retry-After`: soniyalar ("5") yoki HTTP-date. Millisekund yoki null (noto'g'ri/yo'q). */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (value == null) return null
  const v = value.trim()
  if (!v) return null
  if (/^\d+$/.test(v)) return Math.min(Number(v), 86_400) * 1000
  const t = Date.parse(v)
  if (!Number.isFinite(t)) return null
  return Math.max(0, t - now)
}

export const MAX_BACKOFF_MS = 60_000
/** Faqat testlar uchun: kutish vaqtlarini qisqartirish koeffitsienti (ishlab chiqarishda 1). */
export const timing = { scale: 1 }

/**
 * Eksponensial kutish: 1s, 2s, 4s ... maks 60s, ±20% jitter. `Retry-After` bo'lsa u pol bo'ladi
 * (lekin 60 s dan oshmaydi — foydalanuvchi uzoq kutib qolmasin).
 */
export function backoffMs(attempt: number, retryAfterMs: number | null = null, rand: () => number = Math.random): number {
  const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.max(0, attempt))
  const jittered = base * (0.8 + 0.4 * rand())
  const ra = retryAfterMs == null ? 0 : Math.min(MAX_BACKOFF_MS, retryAfterMs)
  return Math.round(Math.min(MAX_BACKOFF_MS, Math.max(jittered, ra)) * timing.scale)
}

/** Parallel ulanishlar pog'onasi: 16 → 8 → 4 → 2 → 1. */
export function lowerConnections(n: number): number {
  return Math.max(1, Math.floor(n / 2))
}

export function isThrottleStatus(status: number): boolean {
  return status === 429 || status === 503
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Bir vazifa ichida ruxsat etilgan parallel ulanishlar: xatoda yarmiga, ketma-ket muvaffaqiyatda +1. */
export class ConnectionGovernor {
  private cur: number
  private streak = 0
  private lastLower = 0
  constructor(
    readonly max: number,
    private readonly growEvery = 8
  ) {
    this.cur = max
  }
  get allowed(): number {
    return this.cur
  }
  /** Bir vaqtda ko'p ulanish xato bersa ham, bir soniyada bir marta kamayadi. */
  onThrottle(now = Date.now()): void {
    this.streak = 0
    if (now - this.lastLower < 1000 && this.lastLower !== 0) return
    this.lastLower = now
    this.cur = lowerConnections(this.cur)
  }
  onSuccess(): void {
    if (this.cur >= this.max) return
    if (++this.streak >= this.growEvery) {
      this.streak = 0
      this.cur++
    }
  }
}

/**
 * Umumiy tezlik cheklovi (bitta vazifaning barcha ulanishlari uchun). `take(n)` baytni "rezerv" qiladi va
 * kerak bo'lsa kutadi; shu sabab uzoq muddatda o'rtacha tezlik `rate` dan oshmaydi. `rate` har safar qayta o'qiladi
 * (sozlama o'zgarsa faol yuklashga ham ta'sir qiladi).
 */
export class RateLimiter {
  private next = 0
  constructor(
    private readonly getRate: () => number | null,
    private readonly clock: () => number = Date.now
  ) {}

  async take(bytes: number, signal?: AbortSignal): Promise<void> {
    const rate = this.getRate()
    if (!rate || rate <= 0) {
      this.next = 0
      return
    }
    const now = this.clock()
    this.next = Math.max(this.next, now) + (bytes / rate) * 1000
    const wait = this.next - now
    if (wait > 1) await abortableSleep(wait, signal)
  }
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(new DOMException('aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Host bo'yicha: bir vaqtdagi vazifalar chegarasi va 429 dan keyingi sovutish. */
export class HostGate {
  private cooldown = new Map<string, number>()
  constructor(
    private readonly maxPerHost: number,
    private readonly cooldownMs: number,
    private readonly clock: () => number = Date.now
  ) {}
  coolDown(host: string): void {
    if (host) this.cooldown.set(host, this.clock() + this.cooldownMs)
  }
  /** Sovutish tugaydigan vaqt (ms) yoki null. */
  coolingUntil(host: string): number | null {
    const t = this.cooldown.get(host)
    if (t === undefined) return null
    if (t <= this.clock()) {
      this.cooldown.delete(host)
      return null
    }
    return t
  }
  canStart(host: string, activeOnHost: number): boolean {
    if (!host) return true
    return activeOnHost < this.maxPerHost && this.coolingUntil(host) === null
  }
}

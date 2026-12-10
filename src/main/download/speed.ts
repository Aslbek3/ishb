/** Oxirgi `windowMs` ichidagi baytlar bo'yicha tezlik (bayt/soniya). */
export class SpeedMeter {
  private samples: Array<{ t: number; bytes: number }> = []

  constructor(private readonly windowMs = 3000) {}

  /** `bytesDone` — jami yuklangan baytlar (o'sib boruvchi). */
  push(bytesDone: number, now = Date.now()): number {
    this.samples.push({ t: now, bytes: bytesDone })
    const from = now - this.windowMs
    while (this.samples.length > 2 && this.samples[1].t <= from) this.samples.shift()
    return this.speed()
  }

  speed(): number {
    if (this.samples.length < 2) return 0
    const a = this.samples[0]
    const b = this.samples[this.samples.length - 1]
    const dt = (b.t - a.t) / 1000
    return dt > 0 ? Math.max(0, (b.bytes - a.bytes) / dt) : 0
  }

  reset(): void {
    this.samples = []
  }
}

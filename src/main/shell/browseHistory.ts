import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { BrowseEntry } from '../../shared/types'

const MAX_ENTRIES = 5000
const FLUSH_MS = 1500

/** Ko'rish tarixi: userData/browse-history.json, eng yangisi birinchi. Yozish kechiktirilgan (debounce). */
export class BrowseHistory {
  private list: BrowseEntry[] = []
  private readonly file = join(app.getPath('userData'), 'browse-history.json')
  private timer: NodeJS.Timeout | null = null

  constructor() {
    if (existsSync(this.file)) {
      try {
        const p = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
        if (Array.isArray(p)) {
          this.list = p
            .filter((e): e is BrowseEntry => !!e && typeof e.id === 'string' && typeof e.url === 'string' && typeof e.visitedAt === 'number')
            .map((e) => ({ ...e, title: typeof e.title === 'string' ? e.title : '' }))
            .slice(0, MAX_ENTRIES)
        }
      } catch {
        /* buzilgan fayl: bo'sh tarix */
      }
    }
  }

  get(): BrowseEntry[] {
    return this.list
  }

  /** Asosiy freym navigatsiyasi tugaganda; faqat http/https. Ketma-ket bir xil URL takrorlanmaydi. */
  record(url: string, title: string): void {
    if (!/^https?:\/\//i.test(url)) return
    const top = this.list[0]
    if (top && top.url === url) {
      if (title && top.title !== title) {
        top.title = title
        this.schedule()
      }
      return
    }
    this.list.unshift({ id: randomUUID(), url, title, visitedAt: Date.now() })
    if (this.list.length > MAX_ENTRIES) this.list.length = MAX_ENTRIES
    this.schedule()
  }

  /** Sarlavha yangilanganda: shu URL'ning eng oxirgi yozuvi (faqat tepada bo'lsa) */
  updateTitle(url: string, title: string): void {
    const top = this.list[0]
    if (top && top.url === url && title && top.title !== title) {
      top.title = title
      this.schedule()
    }
  }

  remove(id: string): void {
    this.list = this.list.filter((e) => e.id !== id)
    this.schedule()
  }

  clear(): void {
    this.list = []
    this.schedule()
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(this.list), 'utf8')
      renameSync(tmp, this.file)
    } catch {
      /* disk xatosi: keyingi urinishda yoziladi */
    }
  }

  private schedule(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), FLUSH_MS)
  }
}

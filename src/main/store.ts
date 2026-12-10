import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'

/** userData ichidagi oddiy JSON fayl (native modulsiz). */
export class JsonStore<T> {
  private data: T
  private readonly file: string

  constructor(name: string, defaults: T) {
    this.file = join(app.getPath('userData'), `${name}.json`)
    this.data = defaults
    if (existsSync(this.file)) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
        this.data = Array.isArray(defaults)
          ? (parsed as T)
          : ({ ...defaults, ...(parsed as object) } as T)
      } catch {
        // buzilgan fayl — standart qiymatlar bilan davom etamiz
      }
    }
  }

  get(): T {
    return this.data
  }

  set(next: T): void {
    this.data = next
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, this.file)
  }
}

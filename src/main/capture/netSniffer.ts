import { randomUUID } from 'node:crypto'
import type { Session } from 'electron'
import { type CaptureEntry, type CaptureKind, type HookRecord } from '../../shared/capture'
import { fetchText } from './fetchText'
import { normalizeUrl } from './urlNorm'
import { buildChromeUserAgent } from '../ua'
import { detectDrm, looksLikeHlsMaster, looksLikeHlsMedia } from './drmCheck'
import { logCapture } from './captureLog'
import { absorbableMedia, placeMedia, qualityHeight, stripQuality, urlKey } from './grouping'
import { hlsDuration, mpdDuration, parseHlsMaster, parseHlsSegments, parseMpd } from './variants'

const MAX_PER_TAB = 50
const MIN_FILE_BYTES = 20_000
const KEEP_HEADERS = /^(cookie|user-agent|referer|origin|sec-fetch-.*|authorization|accept-language)$/i

type Raw = Electron.OnBeforeRequestListenerDetails
type Candidate = 'file' | 'hls' | 'dash' | 'segment'

interface Pending {
  main: boolean
  frameKey?: number
  tabId: number
  url: string
  method: string
  headers: Record<string, string>
}

function extOf(url: string): string {
  try {
    const m = /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)
    return m ? m[1].toLowerCase() : ''
  } catch {
    return ''
  }
}

function dirOf(url: string): string {
  try {
    const u = new URL(url)
    return u.origin + u.pathname.replace(/[^/]*$/, '')
  } catch {
    return url
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

const stripHash = normalizeUrl

export function classify(url: string, contentType: string | null): Candidate | null {
  const ext = extOf(url)
  const ct = (contentType ?? '').toLowerCase().split(';')[0].trim()
  if (ext === 'ts' || ext === 'm4s' || ct === 'video/mp2t' || ct === 'video/iso.segment') return 'segment'
  if (ext === 'm3u8' || ct === 'application/vnd.apple.mpegurl' || ct === 'application/x-mpegurl' || ct === 'audio/mpegurl')
    return 'hls'
  if (ext === 'mpd' || ct === 'application/dash+xml') return 'dash'
  if (ext === 'mp4' || ext === 'webm' || ct.startsWith('video/')) return 'file'
  return null
}

export class NetSniffer {
  private pending = new Map<number, Pending>()
  private entries = new Map<number, CaptureEntry[]>()
  /** entry.id -> ota playlist bola URL'lari (master uchun) */
  private children = new Map<string, Set<string>>()
  /** tab -> segment URL -> entry.id */
  private segOwner = new Map<number, Map<string, string>>()
  private inflight = new Set<string>()
  private hookHeaders = new Map<string, Record<string, string>>()
  private blobs = new Map<string, string>()
  private mse = new Map<number, Set<string>>()
  private looseBlob = new Map<number, string>()
  private emitTimers = new Map<number, NodeJS.Timeout>()

  constructor(
    private readonly ses: Session,
    private readonly resolveTab: (webContentsId: number) => number | undefined,
    private readonly onChange: (tabId: number) => void
  ) {}

  // ---------- webRequest ----------
  onBeforeRequest(d: Raw): void {
    if (d.webContentsId == null) return
    const tabId = this.resolveTab(d.webContentsId)
    if (tabId == null || !/^https?:/i.test(d.url)) return
    this.pending.set(d.id, {
      main: d.resourceType === 'mainFrame',
      frameKey: d.frame?.frameTreeNodeId,
      tabId,
      url: stripHash(d.url),
      method: d.method,
      headers: {}
    })
    if (this.pending.size > 3000) {
      const first = this.pending.keys().next().value
      if (first !== undefined) this.pending.delete(first)
    }
  }

  onSendHeaders(d: Electron.OnSendHeadersListenerDetails): void {
    const p = this.pending.get(d.id)
    if (!p) return
    for (const [k, v] of Object.entries(d.requestHeaders)) {
      if (KEEP_HEADERS.test(k)) p.headers[k.toLowerCase()] = String(v)
    }
  }

  onHeadersReceived(d: Electron.OnHeadersReceivedListenerDetails): void {
    const p = this.pending.get(d.id)
    if (!p) return
    this.pending.delete(d.id)
    if (d.statusCode >= 400 || d.statusCode === 204 || d.statusCode === 304) return
    const h: Record<string, string> = {}
    for (const [k, v] of Object.entries(d.responseHeaders ?? {})) h[k.toLowerCase()] = Array.isArray(v) ? v[0] : String(v)
    const contentType = h['content-type'] ?? null
    let contentLength: number | null = null
    const range = /\/(\d+)\s*$/.exec(h['content-range'] ?? '')
    if (range) contentLength = Number(range[1])
    else if (d.statusCode !== 206 && h['content-length']) contentLength = Number(h['content-length']) || null
    const kind = classify(p.url, contentType)
    if (!kind) return
    if (kind !== 'segment') logCapture({ url: p.url, method: p.method, status: d.statusCode, contentType, headers: p.headers })
    // Asosiy sahifa faqat javobi haqiqatan media bo'lsa (HTML sahifalar emas) hisobga olinadi
    if (p.main && !/^(video|audio)\/|mpegurl|dash\+xml/i.test(contentType ?? '')) return
    void this.accept(p.tabId, kind, p.url, p.method, p.headers, contentType, contentLength, p.frameKey)
  }

  // ---------- hook (sahifa dunyosidan) ----------
  onHook(tabId: number, rec: HookRecord, frameKey?: number): void {
    switch (rec.type) {
      case 'request': {
        if (!/^https?:/i.test(rec.url)) return
        const url = stripHash(rec.url)
        this.hookHeaders.set(`${tabId}|${url}`, { ...(this.hookHeaders.get(`${tabId}|${url}`) ?? {}), ...rec.headers })
        if (this.hookHeaders.size > 500) {
          const first = this.hookHeaders.keys().next().value
          if (first !== undefined) this.hookHeaders.delete(first)
        }
        const e = this.find(tabId, url)
        if (e) Object.assign(e.requestHeaders, this.cleanHook(rec.headers))
        break
      }
      case 'media-src':
        break // URL'ni webRequest ushlaydi
      case 'dom-scan':
        void this.domScan(tabId, rec.pageUrl, rec.urls, frameKey)
        break
      case 'blob': {
        let linked = false
        for (const src of rec.sources) {
          const url = stripHash(src)
          const e = this.find(tabId, url)
          if (e) {
            e.blobUrl = rec.blobUrl
            linked = true
            this.emit(tabId)
          } else this.blobs.set(`${tabId}|${url}`, rec.blobUrl)
        }
        if (!linked) {
          // manba hali noma'lum (MediaSource avval yaratiladi) — keyingi yozuvga bog'lanadi
          const open = this.list(tabId).find((e) => !e.blobUrl && e.kind !== 'file')
          if (open) {
            open.blobUrl = rec.blobUrl
            this.emit(tabId)
          } else this.looseBlob.set(tabId, rec.blobUrl)
        }
        break
      }
      case 'mse': {
        const set = this.mse.get(tabId) ?? new Set<string>()
        set.add(rec.mime.slice(0, 200))
        this.mse.set(tabId, set)
        for (const e of this.entries.get(tabId) ?? []) e.mimeHints = [...set]
        break
      }
    }
  }

  /** DOM'dagi <video>/<audio> manzillari: sahifaning o'z sarlavhalari (UA, Referer, Origin, Cookie) bilan. */
  private async domScan(tabId: number, pageUrl: string, urls: string[], frameKey?: number): Promise<void> {
    let origin = ''
    try {
      origin = new URL(pageUrl).origin
    } catch {
      return
    }
    for (const raw of urls) {
      if (!/^https?:/i.test(raw)) continue
      const url = stripHash(raw)
      const kind = classify(url, null)
      if (kind === 'segment') continue
      const headers: Record<string, string> = { 'user-agent': buildChromeUserAgent(), referer: pageUrl }
      if (origin !== new URL(url).origin) headers['origin'] = origin
      try {
        const cookies = await this.ses.cookies.get({ url })
        if (cookies.length) headers['cookie'] = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
      } catch {
        /* cookie ixtiyoriy */
      }
      logCapture({ url, method: 'GET', status: null, contentType: null, headers })
      await this.accept(tabId, kind ?? 'file', url, 'GET', headers, null, null, frameKey, true)
    }
  }

  private cleanHook(h: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(h)) if (typeof v === 'string' && !/^(content-length|host)$/i.test(k)) out[k.toLowerCase()] = v
    return out
  }

  // ---------- ro'yxat ----------
  list(tabId: number): CaptureEntry[] {
    return this.entries.get(tabId) ?? []
  }

  clearTab(tabId: number): void {
    this.entries.delete(tabId)
    this.segOwner.delete(tabId)
    this.mse.delete(tabId)
    this.looseBlob.delete(tabId)
    for (const m of [this.hookHeaders, this.blobs]) for (const k of [...m.keys()]) if (k.startsWith(`${tabId}|`)) m.delete(k)
    this.onChange(tabId)
  }

  private find(tabId: number, url: string): CaptureEntry | undefined {
    const k = urlKey(url)
    return this.list(tabId).find((e) => e.url === url) ?? this.list(tabId).find((e) => urlKey(e.url) === k)
  }

  private emit(tabId: number): void {
    if (this.emitTimers.has(tabId)) return
    this.emitTimers.set(
      tabId,
      setTimeout(() => {
        this.emitTimers.delete(tabId)
        this.onChange(tabId)
      }, 250)
    )
  }

  private insert(tabId: number, entry: CaptureEntry): void {
    const list = this.entries.get(tabId) ?? []
    list.unshift(entry)
    if (list.length > MAX_PER_TAB) {
      for (const dropped of list.splice(MAX_PER_TAB)) this.children.delete(dropped.id)
    }
    this.entries.set(tabId, list)
    this.emit(tabId)
  }

  private remove(tabId: number, ids: Set<string>): void {
    this.entries.set(
      tabId,
      this.list(tabId).filter((e) => !ids.has(e.id))
    )
    for (const id of ids) this.children.delete(id)
  }

  // ---------- qabul qilish ----------
  private async accept(
    tabId: number,
    kind: Candidate,
    url: string,
    method: string,
    headers: Record<string, string>,
    contentType: string | null,
    contentLength: number | null,
    frameKey?: number,
    explicit = false
  ): Promise<void> {
    if (kind === 'segment') return this.linkSegment(tabId, url)
    const existing = this.find(tabId, url)
    if (existing) {
      // DOM'dan oldin topilgan yozuvni haqiqiy so'rov ma'lumotlari bilan boyitamiz
      if (kind === 'file' && existing.kind === 'file') {
        Object.assign(existing.requestHeaders, headers)
        if (contentType) existing.contentType = contentType
        if (contentLength !== null) existing.contentLength = contentLength
        existing.time = Date.now()
        this.emit(tabId)
      }
      if (existing.url !== url && existing.kind === kind) {
        // bir xil resurs, yangi token: eng yangi havola va sarlavhalar saqlanadi
        existing.url = url
        Object.assign(existing.requestHeaders, headers)
        existing.time = Date.now()
        this.emit(tabId)
      }
      return
    }
    const extra = this.hookHeaders.get(`${tabId}|${url}`)
    const requestHeaders = { ...headers, ...(extra ? this.cleanHook(extra) : {}) }

    if (kind === 'file') {
      if (contentLength !== null && contentLength < MIN_FILE_BYTES) return
      // HLS/DASH katalogidagi .mp4 bo'laklar segment hisoblanadi
      const parent = explicit ? undefined : this.guessParent(tabId, url)
      if (parent) return this.bump(parent)
      this.insert(tabId, this.makeEntry(tabId, 'file', url, method, requestHeaders, contentType, contentLength, frameKey))
      return
    }

    const key = `${tabId}|${urlKey(url)}`
    if (this.inflight.has(key)) return
    this.inflight.add(key)
    try {
      await this.analyze(tabId, kind, url, method, requestHeaders, contentType, contentLength, frameKey)
    } finally {
      this.inflight.delete(key)
    }
  }

  private makeEntry(
    tabId: number,
    kind: CaptureKind,
    url: string,
    method: string,
    requestHeaders: Record<string, string>,
    contentType: string | null,
    contentLength: number | null,
    frameKey?: number
  ): CaptureEntry {
    const mse = this.mse.get(tabId)
    const blobUrl = this.blobs.get(`${tabId}|${url}`) ?? (kind !== 'file' ? this.looseBlob.get(tabId) : undefined)
    return {
      id: randomUUID(),
      url,
      method,
      requestHeaders,
      contentType,
      contentLength,
      tabId,
      time: Date.now(),
      kind,
      drm: false,
      variants:
        kind === 'file'
          ? [{ kind: 'video', height: null, width: null, bandwidth: null, codecs: null, url, headers: requestHeaders }]
          : [],
      segmentCount: 0,
      ...(frameKey !== undefined ? { frameKey } : {}),
      ...(blobUrl ? { blobUrl } : {}),
      ...(mse ? { mimeHints: [...mse] } : {})
    }
  }

  private async analyze(
    tabId: number,
    kind: 'hls' | 'dash',
    url: string,
    method: string,
    headers: Record<string, string>,
    contentType: string | null,
    contentLength: number | null,
    frameKey?: number
  ): Promise<void> {
    const entry = this.makeEntry(tabId, kind, url, method, headers, contentType, contentLength, frameKey)
    let text = ''
    try {
      text = await fetchText(this.ses, url, headers)
    } catch {
      this.insert(tabId, entry)
      return
    }
    if (kind === 'dash') {
      entry.drm = detectDrm('dash', text)
      entry.variants = parseMpd(text, url, headers)
      entry.durationSec = mpdDuration(text)
      this.insert(tabId, entry)
      return
    }

    if (looksLikeHlsMaster(text)) {
      const { variants, childUrls } = parseHlsMaster(text, url, headers)
      entry.variants = variants
      entry.drm = detectDrm('hls', text)
      this.children.set(entry.id, new Set(childUrls))
      // oldin alohida kelgan media playlistlar endi shu master'ga bog'lanadi
      const absorbed = new Set(absorbableMedia(this.list(tabId), url, childUrls).map((e) => e.id))
      for (const e of this.list(tabId)) if (absorbed.has(e.id)) entry.segmentCount += e.segmentCount
      if (absorbed.size) this.remove(tabId, absorbed)
      this.insert(tabId, entry)
      if (variants[0]) {
        try {
          const first = await fetchText(this.ses, variants[0].url, headers)
          entry.durationSec = hlsDuration(first)
          if (!entry.drm && detectDrm('hls', first)) {
            entry.drm = true
            this.emit(tabId)
          }
        } catch {
          /* ixtiyoriy tekshiruv */
        }
      }
      return
    }

    if (looksLikeHlsMedia(text)) {
      const drm = detectDrm('hls', text)
      let parent = this.list(tabId).find((e) => this.children.get(e.id)?.has(url))
      if (!parent) {
        // sifat belgisi (_720p) olib tashlangan URL bo'yicha master/guruhni topish
        const placed = placeMedia(this.list(tabId), url, headers)
        if (placed) {
          parent = placed.target
          this.children.set(parent.id, (this.children.get(parent.id) ?? new Set<string>()).add(url))
          if (placed.addedVariant) this.emit(tabId)
        }
      }
      const owner = parent ?? entry
      this.registerSegments(tabId, owner.id, parseHlsSegments(text, url))
      owner.durationSec ??= hlsDuration(text)
      if (parent) {
        if (drm && !parent.drm) {
          parent.drm = true
          this.emit(tabId)
        }
        return
      }
      entry.drm = drm
      entry.variants = [{ kind: 'video', height: qualityHeight(url), width: null, bandwidth: null, codecs: null, url, headers }]
      const base = stripQuality(url)
      if (base) entry.groupBase = urlKey(base)
      this.insert(tabId, entry)
      return
    }
    // HLS ko'rinishida emas (masalan, xato sahifa) — e'tiborsiz
  }

  /** Havola muddati tugaganda: playlistni qayta yuklab, yozuvni yangilaydi. */
  async reanalyze(tabId: number, entryId: string): Promise<{ ok: true; entry: CaptureEntry } | { ok: false; error: string }> {
    const entry = this.list(tabId).find((e) => e.id === entryId)
    if (!entry || entry.kind !== 'hls') return { ok: false, error: 'not found' }
    let text: string
    try {
      text = await fetchText(this.ses, entry.url, entry.requestHeaders)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    if (looksLikeHlsMaster(text)) {
      const { variants, childUrls } = parseHlsMaster(text, entry.url, entry.requestHeaders)
      if (variants.length) {
        const have = new Set(variants.map((v) => urlKey(v.url)))
        // oldin biriktirilgan (nomi bo'yicha) variantlar saqlanadi
        entry.variants = [...variants, ...entry.variants.filter((v) => !have.has(urlKey(v.url)))]
        this.children.set(entry.id, new Set([...(this.children.get(entry.id) ?? []), ...childUrls]))
      }
      entry.drm = detectDrm('hls', text) || entry.drm
    } else if (looksLikeHlsMedia(text)) {
      entry.durationSec = hlsDuration(text) ?? entry.durationSec
    } else {
      return { ok: false, error: 'not a playlist' }
    }
    this.emit(tabId)
    return { ok: true, entry }
  }

  private registerSegments(tabId: number, entryId: string, urls: string[]): void {
    const map = this.segOwner.get(tabId) ?? new Map<string, string>()
    for (const u of urls) map.set(stripHash(u), entryId)
    while (map.size > 20000) {
      const first = map.keys().next().value
      if (first === undefined) break
      map.delete(first)
    }
    this.segOwner.set(tabId, map)
  }

  private guessParent(tabId: number, segUrl: string): CaptureEntry | undefined {
    const exact = this.segOwner.get(tabId)?.get(segUrl)
    const list = this.list(tabId).filter((e) => e.kind !== 'file')
    if (exact) return list.find((e) => e.id === exact) ?? undefined
    const dir = dirOf(segUrl)
    const byDir = list.find((e) => dir.startsWith(dirOf(e.url)) || dirOf(e.url).startsWith(dir))
    if (byDir) return byDir
    const host = hostOf(segUrl)
    return list.find((e) => hostOf(e.url) === host)
  }

  private linkSegment(tabId: number, url: string): void {
    const parent = this.guessParent(tabId, url)
    if (parent) this.bump(parent)
  }

  private bump(e: CaptureEntry): void {
    e.segmentCount++
    this.emit(e.tabId)
  }
}

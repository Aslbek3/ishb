import type { Bins } from '../download/types'
import type { DownloadAddRequest, DownloadTask } from '../../shared/download'
import { ErrorCode, OqimError } from '../../shared/errors'
import type { ModalMessage } from '../../shared/types'
import { YT_BEST, type YtListing, type YtdlpModalState, type YtdlpStart } from '../../shared/ytdlp'
import { formatSelector, listPageFormats, type PageEnv } from './pageJob'

/** Sahifa uchun yt-dlp sarlavhalari: Referer, UA, Origin + ushlangan so'rovlardagi boshqa sarlavhalar. Cookie fayli orqali beriladi. */
export function buildPageHeaders(pageUrl: string, userAgent: string, captured: Array<Record<string, string>> = []): Record<string, string> {
  const out: Record<string, string> = { Referer: pageUrl, 'User-Agent': userAgent }
  try {
    out['Origin'] = new URL(pageUrl).origin
  } catch {
    /* noto'g'ri URL: Origin yo'q */
  }
  const skip = /^(cookie|range|host|content-length|content-type|accept-encoding|connection|referer|user-agent|origin|if-[\w-]+|authorization|proxy-[\w-]+)$/i
  const have = new Set(Object.keys(out).map((k) => k.toLowerCase()))
  for (const h of captured) {
    for (const [k, v] of Object.entries(h ?? {})) {
      if (typeof v !== 'string' || !v || skip.test(k) || have.has(k.toLowerCase())) continue
      have.add(k.toLowerCase())
      out[k] = v
    }
  }
  return out
}

export interface FlowDeps {
  show: (m: ModalMessage) => void
  hide: () => void
  tabInfo: (tabId: number) => { title: string; url: string } | null
  /** Shu tabda ushlangan so'rovlarning sarlavhalari */
  captured: (tabId: number) => Array<Record<string, string>>
  userAgent: () => string
  bins: () => Promise<Bins>
  env: (bins: Bins) => PageEnv
  /** ffmpeg ishlaydimi (video+audio birlashtirish mumkinmi) */
  canMerge: () => boolean
  add: (req: DownloadAddRequest) => DownloadTask
  /** Sahifa video sahifasiga o'xshaydimi (yo'q bo'lsa yt-dlp ishga tushirilmaydi, tushunarli xabar chiqadi) */
  looksLikeVideo?: (tabId: number) => Promise<boolean>
}

/** Vositalarni tayyorlash (yt-dlp yuklash) va formatlar ro'yxatini olish uchun umumiy chegara: cheksiz kutish bo'lmasin. */
const BINS_TIMEOUT_MS = 120_000
const LIST_TIMEOUT_MS = 60_000

function withTimeout<T>(p: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OqimError(ErrorCode.TIMEOUT, 'vaqt tugadi')), ms)
    const done = (): void => clearTimeout(timer)
    signal.addEventListener('abort', done, { once: true })
    p.then(
      (v) => (done(), resolve(v)),
      (e) => (done(), reject(e))
    )
  })
}

interface Current {
  tabId: number
  url: string
  title: string
  host: string
  headers: Record<string, string>
  listing: YtListing | null
  canMerge: boolean
}

/** "Sayt orqali urinish": formatlar ro'yxati → tanlov → navbatga `kind: 'page'` vazifa. */
export class YtdlpFlow {
  private token = 0
  private ac: AbortController | null = null
  private cur: Current | null = null

  constructor(private readonly d: FlowDeps) {}

  open(tabId: number, force = false): boolean {
    const info = this.d.tabInfo(tabId)
    if (!info || !/^https?:\/\//i.test(info.url)) return false
    let host = ''
    try {
      host = new URL(info.url).hostname
    } catch {
      return false
    }
    this.cancel()
    const token = ++this.token
    const ac = new AbortController()
    this.ac = ac
    const title = info.title || host
    const cur: Current = {
      tabId,
      url: info.url,
      title,
      host,
      headers: buildPageHeaders(info.url, this.d.userAgent(), this.d.captured(tabId)),
      listing: null,
      canMerge: this.d.canMerge()
    }
    this.cur = cur
    const base = { tabId, pageUrl: info.url, title, host }
    this.d.show({ kind: 'ytdlp', state: { phase: 'loading', ...base } })
    void (async () => {
      let state: YtdlpModalState
      try {
        if (!force && this.d.looksLikeVideo && !(await this.d.looksLikeVideo(tabId))) {
          if (ac.signal.aborted || token !== this.token) return
          this.d.show({ kind: 'ytdlp', state: { phase: 'error', ...base, code: ErrorCode.NO_VIDEO, detail: '' } })
          return
        }
        const bins = await withTimeout(this.d.bins(), BINS_TIMEOUT_MS, ac.signal)
        const listing = await listPageFormats({ ...this.d.env(bins), req: { url: cur.url, headers: cur.headers }, signal: ac.signal, timeoutMs: LIST_TIMEOUT_MS })
        cur.listing = listing
        state = { phase: 'ready', ...base, listing, canMerge: cur.canMerge }
      } catch (e) {
        if (ac.signal.aborted || token !== this.token) return
        const code = e instanceof OqimError ? e.code : ErrorCode.YTDLP_FAIL
        state = { phase: 'error', ...base, code, detail: e instanceof Error ? e.message : String(e) }
      }
      if (token === this.token) this.d.show({ kind: 'ytdlp', state })
    })()
    return true
  }

  /** Oyna yopilganda: ishlayotgan `-F` to'xtatiladi. */
  cancel(): void {
    this.token++
    this.ac?.abort()
    this.ac = null
  }

  /** Joriy sahifaning asosiy sayti (LOGIN_REQUIRED da "Saytni ochish" uchun). */
  siteUrl(): string | null {
    if (!this.cur) return null
    try {
      return new URL(this.cur.url).origin
    } catch {
      return null
    }
  }

  start(raw: unknown): DownloadTask | null {
    const r = raw as Partial<YtdlpStart> | null
    const cur = this.cur
    if (!r || !cur || !cur.listing || r.tabId !== cur.tabId || typeof r.formatId !== 'string') return null
    const fmt = r.formatId === YT_BEST ? null : cur.listing.formats.find((f) => f.id === r.formatId)
    if (r.formatId !== YT_BEST && !fmt) return null
    if (fmt?.videoOnly && !cur.canMerge) return null // ffmpeg'siz birlashtirib bo'lmaydi
    const playlist = r.playlist === true && !!cur.listing.playlist
    const selector = formatSelector(fmt ? fmt.id : null, cur.canMerge, !!fmt?.videoOnly)
    const task = this.d.add({
      tabId: cur.tabId,
      source: 'ytdlp',
      url: cur.url,
      headers: cur.headers,
      kind: 'page',
      quality: { height: fmt?.height ?? null, bandwidth: null, formatId: selector, playlist },
      title: (playlist ? cur.listing.playlist?.title : null) || cur.title,
      pageUrl: cur.url,
      contentLength: fmt?.bytes ?? null
    })
    this.cancel()
    this.d.hide()
    return task
  }
}

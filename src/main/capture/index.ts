import { pageLooksLikeVideo } from './videoHint'
import { ipcMain, type Session, type WebContents } from 'electron'
import { HOOK_CHANNEL, type HookRecord } from '../../shared/capture'
import type { Lang } from '../../shared/i18n'
import { NetSniffer } from './netSniffer'
import { OPEN_SIGNAL, Overlay } from './overlay'
import type { CaptureEntry } from '../../shared/capture'

function isHookRecord(r: unknown): r is HookRecord {
  if (!r || typeof r !== 'object') return false
  const o = r as Record<string, unknown>
  const str = (v: unknown): v is string => typeof v === 'string' && v.length < 4000
  const strs = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 10 && v.every(str)
  switch (o.type) {
    case 'request':
      return str(o.url) && str(o.method) && !!o.headers && typeof o.headers === 'object' && (o.via === 'xhr' || o.via === 'fetch')
    case 'media-src':
      return str(o.url) && strs(o.sources)
    case 'blob':
      return str(o.blobUrl) && strs(o.sources)
    case 'mse':
      return str(o.mime)
    case 'dom-scan':
      return str(o.pageUrl) && Array.isArray(o.urls) && o.urls.length <= 50 && o.urls.every(str)
    default:
      return false
  }
}

/** Ushlash moduli: tarmoq ushlagich + sahifa hook + overlay. */
export class CaptureService {
  readonly sniffer: NetSniffer
  private readonly overlay: Overlay
  private readonly contents = new Map<number, WebContents>() // tabId -> webContents
  private readonly tabByWc = new Map<number, number>() // webContents.id -> tabId

  /** Sahifa yuklangach shuncha vaqt hech narsa ushlanmasa overlay yt-dlp zaxirasini taklif qiladi. */
  static readonly SUGGEST_AFTER_MS = 8000
  private readonly suggestTimers = new Map<number, NodeJS.Timeout>()
  private readonly suggested = new Set<number>()

  /** Overlay'dagi "Sayt orqali urinish" tugmasi bosilganda (to'liq manzil yt-dlp'ga beriladi). */
  onYtdlp: (tabId: number) => void = () => undefined

  /** Overlay tugmasi bosilganda: tab va shu frame yozuvlari (renderer oynasini ochish uchun). */
  onOpen: (tabId: number, entries: CaptureEntry[]) => void = () => undefined

  constructor(ses: Session, getLang: () => Lang) {
    this.overlay = new Overlay(getLang)
    this.sniffer = new NetSniffer(
      ses,
      (wcId) => this.tabByWc.get(wcId),
      (tabId) => this.refresh(tabId)
    )
    ipcMain.on(HOOK_CHANNEL, (e, rec: unknown) => {
      const tabId = this.tabByWc.get(e.sender.id)
      if (tabId != null && isHookRecord(rec)) this.sniffer.onHook(tabId, rec, e.senderFrame?.frameTreeNodeId)
    })
  }

  attach(tabId: number, wc: WebContents): void {
    this.contents.set(tabId, wc)
    this.tabByWc.set(wc.id, tabId)
    // yangi sahifa navigatsiyasi boshlanganda eski ro'yxat tozalanadi (javob sarlavhalaridan oldin)
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) {
        this.sniffer.clearTab(tabId)
        this.clearSuggest(tabId)
      }
    })
    wc.on('did-stop-loading', () => this.armSuggest(tabId))
    wc.on('console-message', (details: { message?: string } | unknown, ...legacy: unknown[]) => {
      // Electron 35+: yagona ob'ekt; eski imzo: (event, level, message)
      const msg = (details as { message?: string })?.message ?? (typeof legacy[1] === 'string' ? legacy[1] : '')
      if (!msg.startsWith(OPEN_SIGNAL)) return
      try {
        const ids = JSON.parse(msg.slice(OPEN_SIGNAL.length)) as unknown
        if (ids && typeof ids === 'object' && !Array.isArray(ids) && (ids as { ytdlp?: unknown }).ytdlp) {
          this.onYtdlp(tabId)
          return
        }
        if (!Array.isArray(ids)) return
        const set = new Set(ids.filter((x): x is string => typeof x === 'string'))
        const list = this.sniffer.list(tabId).filter((e) => set.has(e.id))
        if (list.length) this.onOpen(tabId, list)
      } catch {
        /* noto'g'ri xabar */
      }
    })
    wc.on('dom-ready', () => this.refresh(tabId))
    wc.on('did-frame-finish-load', () => this.refresh(tabId))
  }

  /** Sahifa video sahifasiga o'xshaydimi (yt-dlp taklifi/urinishi mantiqiymi). */
  looksLikeVideo(tabId: number): Promise<boolean> {
    const wc = this.contents.get(tabId)
    return wc ? pageLooksLikeVideo(wc) : Promise.resolve(true)
  }

  detach(tabId: number): void {
    const wc = this.contents.get(tabId)
    if (wc) this.tabByWc.delete(wc.id)
    this.contents.delete(tabId)
    this.sniffer.clearTab(tabId)
    this.clearSuggest(tabId)
    this.overlay.dispose(tabId)
  }

  private clearSuggest(tabId: number): void {
    const t = this.suggestTimers.get(tabId)
    if (t) clearTimeout(t)
    this.suggestTimers.delete(tabId)
    this.suggested.delete(tabId)
  }

  /** Sahifa yuklanib bo'ldi: SUGGEST_AFTER_MS ichida hech narsa ushlanmasa taklif yoqiladi. */
  private armSuggest(tabId: number): void {
    const wc = this.contents.get(tabId)
    if (!wc || !/^https?:/i.test(wc.getURL())) return
    const old = this.suggestTimers.get(tabId)
    if (old) clearTimeout(old)
    this.suggestTimers.set(
      tabId,
      setTimeout(() => {
        this.suggestTimers.delete(tabId)
        if (this.sniffer.list(tabId).length === 0) {
          // taklif faqat video bo'lishi mumkin sahifalarda (Google kabi oddiy sahifalarda chiqmaydi)
          void this.looksLikeVideo(tabId).then((ok) => {
            if (!ok || this.sniffer.list(tabId).length > 0 || this.contents.get(tabId) !== wc) return
            this.suggested.add(tabId)
            this.refresh(tabId)
          })
        }
      }, CaptureService.SUGGEST_AFTER_MS)
    )
  }

  /**
   * Token muddati tugaganda: sahifadagi videoni seek qildirib, yangi so'rovni (URL + sarlavhalar) ushlashga urinadi.
   * Bir xil origin+yo'l bo'yicha eng yangi yozuv qaytariladi; topilmasa null.
   */
  async refreshContext(tabId: number, oldUrl: string, timeoutMs = 6000): Promise<{ url: string; headers: Record<string, string> } | null> {
    const wc = this.contents.get(tabId)
    if (!wc || wc.isDestroyed()) return null
    const key = (u: string): string => {
      try {
        const x = new URL(u)
        return x.origin + x.pathname
      } catch {
        return u
      }
    }
    const started = Date.now()
    try {
      await wc.mainFrame.executeJavaScript(`(() => { for (const v of document.querySelectorAll('video')) { try {
        const d = v.duration; v.muted = true;
        v.currentTime = isFinite(d) && d > 2 ? Math.min(d - 1, ((v.currentTime || 0) + Math.max(1, d * 0.1)) % d) : (v.currentTime || 0) + 1;
        if (v.play) v.play().catch(() => {}) } catch (e) {} } })()`)
    } catch {
      return null
    }
    const end = started + timeoutMs
    while (Date.now() < end) {
      const hit = this.sniffer.list(tabId).find((e) => e.kind === 'file' && e.time >= started && key(e.url) === key(oldUrl))
      if (hit) return { url: hit.url, headers: { ...hit.requestHeaders } }
      await new Promise((r) => setTimeout(r, 300))
    }
    return null
  }

  /** Sifat oynasidagi "Yangilash": playlistni main'da (yozuvdagi sarlavhalar bilan) qayta yuklaydi. */
  async refreshEntry(tabId: number, id: string): Promise<{ ok: true; entry: CaptureEntry } | { ok: false; error: string }> {
    return this.sniffer.reanalyze(tabId, id)
  }

  entryById(tabId: number, id: string): CaptureEntry | undefined {
    return this.sniffer.list(tabId).find((e) => e.id === id)
  }

  tabIdOf(webContentsId: number): number | undefined {
    return this.tabByWc.get(webContentsId)
  }

  private refresh(tabId: number): void {
    const wc = this.contents.get(tabId)
    if (wc) this.overlay.schedule(tabId, wc, () => this.sniffer.list(tabId), () => this.suggested.has(tabId))
  }
}

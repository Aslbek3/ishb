import { ipcMain, type Session, type WebContents } from 'electron'
import { HOOK_CHANNEL, type HookRecord } from '../../shared/capture'
import type { Lang } from '../../shared/i18n'
import { NetSniffer } from './netSniffer'
import { Overlay } from './overlay'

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
      if (d.isMainFrame && !d.isSameDocument) this.sniffer.clearTab(tabId)
    })
    wc.on('dom-ready', () => this.refresh(tabId))
    wc.on('did-frame-finish-load', () => this.refresh(tabId))
  }

  detach(tabId: number): void {
    const wc = this.contents.get(tabId)
    if (wc) this.tabByWc.delete(wc.id)
    this.contents.delete(tabId)
    this.sniffer.clearTab(tabId)
    this.overlay.dispose(tabId)
  }

  tabIdOf(webContentsId: number): number | undefined {
    return this.tabByWc.get(webContentsId)
  }

  private refresh(tabId: number): void {
    const wc = this.contents.get(tabId)
    if (wc) this.overlay.schedule(tabId, wc, () => this.sniffer.list(tabId))
  }
}

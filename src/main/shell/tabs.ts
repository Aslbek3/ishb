import { BaseWindow, WebContentsView, type WebContents } from 'electron'
import { join } from 'node:path'
import { buildChromeUserAgent } from '../ua'
import { HOME_URL, newTabUrl, resolveInput } from './urls'
import { translatePage } from './translate'
import { errorPageUrl } from './errorPage'
import { t, type Lang } from '../../shared/i18n'
import type { InternalPage, TabInfo } from '../../shared/types'

interface Tab {
  id: number
  view: WebContentsView
  title: string
  favicon: string | null
  loading: boolean
  /** Xato sahifasi ko'rsatilayotganda asl URL */
  failedUrl: string | null
  lastInput: number
  /** Ichki sahifa (oqim://downloads ...): ishonchli renderer, tashqi saytga o'tmaydi */
  internal?: { page: InternalPage; id?: string }
}

const USER_GESTURE_MS = 1500

export class TabManager {
  private tabs: Tab[] = []
  private activeId = -1
  private chromeHeight = 0
  private nextId = 1
  private attached: WebContentsView | null = null

  constructor(
    private readonly win: BaseWindow,
    private readonly getLang: () => Lang,
    private readonly onChange: () => void,
    private readonly hooks: {
      onCreated(id: number, wc: WebContents): void
      onClosed(id: number): void
      /** Tab almashganda (ustida turuvchi ko'rinishlarni qayta tepaga chiqarish uchun) */
      onSwitched?(): void
      /** Asosiy freym navigatsiyasi tugadi (ko'rish tarixi uchun) */
      onVisit?(url: string, title: string): void
      /** Sahifa sarlavhasi yangilandi */
      onTitle?(url: string, title: string): void
      /** Reklama bloklarini yashiruvchi CSS (o'chirilgan bo'lsa null) */
      cosmeticCss?(): string | null
      /** Ichki sahifani renderer bundle'idan yuklaydi */
      loadInternal(wc: WebContents, page: InternalPage, id?: string): void
    }
  ) {
    win.on('resize', () => this.layout())
    win.on('maximize', () => this.layout())
  }

  setChromeHeight(h: number): void {
    this.chromeHeight = h
    this.layout()
  }

  layout(): void {
    const view = this.attached
    if (!view) return
    const { width, height } = this.win.getContentBounds()
    view.setBounds({ x: 0, y: this.chromeHeight, width, height: Math.max(0, height - this.chromeHeight) })
  }

  get active(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId)
  }

  list(): TabInfo[] {
    return this.tabs.map((t) => ({
      id: t.id,
      title: t.title,
      url: this.displayUrl(t),
      favicon: t.favicon,
      loading: t.loading
    }))
  }

  displayUrl(t: Tab): string {
    if (t.internal) return `oqim://${t.internal.page}`
    if (t.failedUrl) return t.failedUrl
    const u = t.view.webContents.getURL()
    return u === 'about:blank' ? '' : u
  }

  /** Ichki sahifa tablarining webContents'i (yuklash/dvigatel hodisalarini yuborish uchun) */
  internalContents(): WebContents[] {
    return this.tabs.filter((x) => x.internal).map((x) => x.view.webContents)
  }

  /** Faol tab ichki sahifami */
  get activeInternal(): boolean {
    return !!this.active?.internal
  }

  /** Tab sarlavhasi va manzili (sifat oynasi / tarix uchun) */
  infoOf(tabId: number): { title: string; url: string } | null {
    const tab = this.tabs.find((x) => x.id === tabId)
    return tab ? { title: tab.title, url: this.displayUrl(tab) } : null
  }

  nav(): { canGoBack: boolean; canGoForward: boolean } {
    const h = this.active?.view.webContents.navigationHistory
    return { canGoBack: !!h?.canGoBack(), canGoForward: !!h?.canGoForward() }
  }

  /** Ichki sahifa tabi (bir xil sahifa/id bo'lsa mavjudiga o'tadi). */
  openInternal(page: InternalPage, id?: string): Tab {
    const ex = this.tabs.find((x) => x.internal?.page === page && x.internal.id === id)
    if (ex) {
      this.switchTo(ex.id)
      return ex
    }
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    const tab: Tab = {
      id: this.nextId++,
      view,
      title: t(this.getLang(), `tab.${page}` as Parameters<typeof t>[1]),
      favicon: null,
      loading: false,
      failedUrl: null,
      lastInput: 0,
      internal: { page, id }
    }
    this.tabs.push(tab)
    const wc = view.webContents
    // Ishonchli sahifa: hech qachon tashqariga o'tmaydi va yangi oyna ocha olmaydi
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('did-start-loading', () => {
      tab.loading = true
      this.onChange()
    })
    wc.on('did-stop-loading', () => {
      tab.loading = false
      this.onChange()
    })
    this.hooks.loadInternal(wc, page, id)
    this.switchTo(tab.id)
    return tab
  }

  create(url?: string, activate = true): Tab {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, '../preload/captureHook.js'),
        nodeIntegrationInSubFrames: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    const tab: Tab = {
      id: this.nextId++,
      view,
      title: '',
      favicon: null,
      loading: false,
      failedUrl: null,
      lastInput: 0
    }
    this.tabs.push(tab)
    this.wire(tab)
    this.hooks.onCreated(tab.id, view.webContents)
    // url berilmasa — foydalanuvchi yangi tabi: bosh sahifa (testlarda about:blank)
    const target = url ?? newTabUrl()
    if (target !== 'about:blank') void view.webContents.loadURL(resolveInput(target))
    if (activate) this.switchTo(tab.id)
    else this.onChange()
    return tab
  }

  private wire(tab: Tab): void {
    const wc: WebContents = tab.view.webContents
    wc.setUserAgent(buildChromeUserAgent())

    // Foydalanuvchi harakati belgisi (popunder'ga qarshi)
    wc.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' || input.type === 'mouseDown') tab.lastInput = Date.now()
    })
    wc.on('input-event', (_e, input) => {
      if (input.type === 'mouseDown' || input.type === 'mouseUp' || input.type === 'touchStart') tab.lastInput = Date.now()
    })

    wc.setWindowOpenHandler(({ url, disposition }) => {
      const gesture = Date.now() - tab.lastInput < USER_GESTURE_MS
      if (gesture && /^https?:/i.test(url)) {
        this.create(url, disposition !== 'background-tab')
      }
      return { action: 'deny' }
    })

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title
      this.hooks.onTitle?.(wc.getURL(), title)
      this.onChange()
    })
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons[0] ?? null
      this.onChange()
    })
    wc.on('did-start-loading', () => {
      tab.loading = true
      this.onChange()
    })
    wc.on('did-stop-loading', () => {
      tab.loading = false
      this.onChange()
    })
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument && !d.url.startsWith('data:')) {
        tab.failedUrl = null
      }
    })
    wc.on('dom-ready', () => {
      const css = this.hooks.cosmeticCss?.()
      if (css && !tab.internal) void wc.insertCSS(css).catch(() => {})
    })
    wc.on('did-navigate', (_e, url) => {
      this.hooks.onVisit?.(url, '')
      this.onChange()
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) this.hooks.onVisit?.(url, wc.getTitle())
      this.onChange()
    })
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED */) return
      tab.failedUrl = url
      tab.title = desc
      void wc.loadURL(errorPageUrl(this.getLang(), url, desc || 'ERR_FAILED'))
    })
  }

  switchTo(id: number): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    if (this.attached && this.attached !== tab.view) this.win.contentView.removeChildView(this.attached)
    this.activeId = id
    this.attached = tab.view
    this.win.contentView.addChildView(tab.view)
    this.layout()
    this.hooks.onSwitched?.()
    this.onChange()
  }

  close(id: number): void {
    const idx = this.tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    const [tab] = this.tabs.splice(idx, 1)
    if (!tab.internal) this.hooks.onClosed(tab.id)
    if (this.attached === tab.view) {
      this.win.contentView.removeChildView(tab.view)
      this.attached = null
    }
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
    if (this.tabs.length === 0) {
      this.create()
      return
    }
    if (this.activeId === id) this.switchTo(this.tabs[Math.min(idx, this.tabs.length - 1)].id)
    else this.onChange()
  }

  go(input: string): void {
    const tab = this.active
    if (tab?.internal) {
      // ichki sahifa tashqi saytga o'tmaydi: manzil yangi tabda ochiladi
      this.create(input)
      return
    }
    if (tab) void tab.view.webContents.loadURL(resolveInput(input))
  }

  back(): void {
    const h = this.active?.view.webContents.navigationHistory
    if (h?.canGoBack()) h.goBack()
  }

  forward(): void {
    const h = this.active?.view.webContents.navigationHistory
    if (h?.canGoForward()) h.goForward()
  }

  reload(): void {
    const tab = this.active
    if (!tab) return
    if (tab.failedUrl) void tab.view.webContents.loadURL(tab.failedUrl)
    else tab.view.webContents.reload()
  }

  /** Faol tabni joyida tarjima qiladi ('orig' — asl holat). Xatoda false. */
  async translateActive(lang: string): Promise<boolean> {
    const tab = this.active
    if (!tab || tab.internal || tab.failedUrl) return false
    return translatePage(tab.view.webContents, lang === 'orig' ? 'off' : lang)
  }

  home(): void {
    this.go(HOME_URL)
  }
}

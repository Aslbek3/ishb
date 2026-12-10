import { BaseWindow, WebContentsView, type WebContents } from 'electron'
import { join } from 'node:path'
import { buildChromeUserAgent } from '../ua'
import { resolveInput, translateUrl } from './urls'
import { errorPageUrl } from './errorPage'
import type { Lang } from '../../shared/i18n'
import type { TabInfo } from '../../shared/types'

interface Tab {
  id: number
  view: WebContentsView
  title: string
  favicon: string | null
  loading: boolean
  /** Xato sahifasi ko'rsatilayotganda asl URL */
  failedUrl: string | null
  lastInput: number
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
    private readonly hooks: { onCreated(id: number, wc: WebContents): void; onClosed(id: number): void }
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
    if (t.failedUrl) return t.failedUrl
    const u = t.view.webContents.getURL()
    return u === 'about:blank' ? '' : u
  }

  nav(): { canGoBack: boolean; canGoForward: boolean } {
    const h = this.active?.view.webContents.navigationHistory
    return { canGoBack: !!h?.canGoBack(), canGoForward: !!h?.canGoForward() }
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
    if (url) void view.webContents.loadURL(resolveInput(url))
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
    wc.on('did-navigate', () => this.onChange())
    wc.on('did-navigate-in-page', () => this.onChange())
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
    this.onChange()
  }

  close(id: number): void {
    const idx = this.tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    const [tab] = this.tabs.splice(idx, 1)
    this.hooks.onClosed(tab.id)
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

  translateActive(lang: string): void {
    const tab = this.active
    if (!tab) return
    const url = this.displayUrl(tab)
    if (url) this.create(translateUrl(url, lang), true)
  }
}

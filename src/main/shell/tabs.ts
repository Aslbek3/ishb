import { BaseWindow, Menu, WebContentsView, clipboard, session, shell, type ContextMenuParams, type WebContents } from 'electron'
import { join } from 'node:path'
import { buildChromeUserAgent } from '../ua'
import { HOME_URL, externalScheme, internalPageOf, isOpenableUrl, isSafeNavigationUrl, newTabUrl, resolveInput, searchUrl } from './urls'
import { buildPageMenu, buildTabBarMenu, buildTabMenu, type MenuAction, type TabMenuAction } from './menus'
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
  /** Maxfiy tab: xotiradagi session, tarix/xatcho'p/ushlagichsiz */
  incognito?: boolean
}

/** Barcha maxfiy tablar shu bitta xotiradagi (persist: siz) partition'ni ulashadi; oxirgisi yopilganda tozalanadi */
export const INCOGNITO_PARTITION = 'oqim-incognito'
const MAX_CLOSED = 15

export interface SessionTab {
  url: string
  title: string
}

const USER_GESTURE_MS = 1500

export class TabManager {
  private tabs: Tab[] = []
  private activeId = -1
  private chromeHeight = 0
  private nextId = 1
  private attached: WebContentsView | null = null
  private closed: SessionTab[] = []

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
      /** Shu tabda ushlagich video topganmi (o'ng tugma menyusi uchun) */
      hasCaptured?(tabId: number): boolean
      /** Menyudan "Videoni yuklash" (viaSite=false: sifat oynasi; true: yt-dlp orqali sayt) */
      onVideoDownload?(tabId: number, viaSite: boolean): void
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
      loading: t.loading,
      ...(t.incognito ? { incognito: true } : {})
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

  create(url?: string, activate = true, incognito = false): Tab {
    const internalPage = url ? internalPageOf(resolveInput(url)) : null
    if (internalPage) return this.openInternal(internalPage)
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, '../preload/captureHook.js'),
        nodeIntegrationInSubFrames: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        ...(incognito ? { partition: INCOGNITO_PARTITION } : {})
      }
    })
    const tab: Tab = {
      id: this.nextId++,
      view,
      title: '',
      favicon: null,
      loading: false,
      failedUrl: null,
      lastInput: 0,
      ...(incognito ? { incognito: true } : {})
    }
    this.tabs.push(tab)
    this.wire(tab)
    // Maxfiy tabda ushlash o'chirilgan (CaptureService faqat asosiy session'ga ulangan)
    if (!incognito) this.hooks.onCreated(tab.id, view.webContents)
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
      if (gesture && isOpenableUrl(url)) {
        this.create(url, disposition !== 'background-tab', tab.incognito === true)
      } else if (gesture && externalScheme(url)) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })

    // Sahifa navigatsiyasi faqat http/https/about:blank; mailto:/tel: tizim ilovasida (faqat foydalanuvchi harakatidan keyin)
    const guard = (e: { preventDefault(): void }, url: string): void => {
      if (isSafeNavigationUrl(url)) return
      e.preventDefault()
      if (externalScheme(url) && Date.now() - tab.lastInput < USER_GESTURE_MS) void shell.openExternal(url)
    }
    wc.on('will-navigate', (e, url) => guard(e, url))
    wc.on('will-redirect', (e, url) => guard(e, url))
    wc.on('context-menu', (_e, params) => this.showContextMenu(tab, params))

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title
      if (!tab.incognito) this.hooks.onTitle?.(wc.getURL(), title)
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
      if (!tab.incognito) this.hooks.onVisit?.(url, '')
      this.onChange()
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame && !tab.incognito) this.hooks.onVisit?.(url, wc.getTitle())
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
    if (!tab.internal && !tab.incognito) {
      this.hooks.onClosed(tab.id)
      const url = this.displayUrl(tab)
      if (/^https?:\/\//i.test(url)) {
        this.closed.push({ url, title: tab.title })
        if (this.closed.length > MAX_CLOSED) this.closed.shift()
      }
    }
    if (this.attached === tab.view) {
      this.win.contentView.removeChildView(tab.view)
      this.attached = null
    }
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
    // oxirgi maxfiy tab yopilsa: xotiradagi cookie/kesh tozalanadi
    if (tab.incognito && !this.tabs.some((x) => x.incognito)) {
      const ses = session.fromPartition(INCOGNITO_PARTITION)
      void ses.clearStorageData().catch(() => {})
      void ses.clearCache().catch(() => {})
    }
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
    if (!tab) return
    const target = resolveInput(input)
    const page = internalPageOf(target)
    if (page) this.openInternal(page)
    else void tab.view.webContents.loadURL(target)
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

  /** Tabni joyini almashtirish */
  move(id: number, toIndex: number): void {
    const from = this.tabs.findIndex((x) => x.id === id)
    if (from < 0) return
    const to = Math.max(0, Math.min(this.tabs.length - 1, Math.trunc(toIndex)))
    if (to === from) return
    const [tab] = this.tabs.splice(from, 1)
    this.tabs.splice(to, 0, tab)
    this.onChange()
  }

  get canReopen(): boolean {
    return this.closed.length > 0
  }

  /** Oxirgi yopilgan tabni qayta ochadi */
  reopenClosed(): boolean {
    const c = this.closed.pop()
    if (!c) return false
    this.create(c.url)
    return true
  }

  duplicate(id: number): void {
    const tab = this.tabs.find((x) => x.id === id)
    if (!tab || tab.internal) return
    const url = this.displayUrl(tab)
    const n = this.create(url || undefined, true, tab.incognito === true)
    const from = this.tabs.findIndex((x) => x.id === id)
    if (from >= 0) this.move(n.id, from + 1)
  }

  closeOthers(id: number): void {
    for (const x of this.tabs.slice()) if (x.id !== id) this.close(x.id)
  }

  reloadTab(id: number): void {
    const tab = this.tabs.find((x) => x.id === id)
    if (!tab || tab.internal) return
    if (tab.failedUrl) void tab.view.webContents.loadURL(tab.failedUrl)
    else tab.view.webContents.reload()
  }

  /** Sessiyani tiklash uchun: oddiy http(s) tablar va faol tab indeksi */
  sessionSnapshot(): { tabs: SessionTab[]; active: number } {
    const list = this.tabs.filter((x) => !x.internal && !x.incognito)
    const tabs: SessionTab[] = []
    let active = 0
    for (const x of list) {
      const url = this.displayUrl(x)
      if (!/^https?:\/\//i.test(url)) continue
      if (x.id === this.activeId) active = tabs.length
      tabs.push({ url, title: x.title })
    }
    return { tabs, active }
  }

  /** Tab (id) yoki tab paneli bo'sh joyi (null) uchun tizim menyusi */
  showTabMenu(id: number | null): void {
    const lang = this.getLang()
    const tr = (k: Parameters<typeof t>[1]): string => t(lang, k)
    const tab = id == null ? undefined : this.tabs.find((x) => x.id === id)
    const entries = tab ? buildTabMenu({ internal: !!tab.internal, tabCount: this.tabs.length }, tr) : buildTabBarMenu({ canReopen: this.canReopen }, tr)
    const run = (a: TabMenuAction): void => {
      if (a === 'reload' && tab) this.reloadTab(tab.id)
      else if (a === 'duplicate' && tab) this.duplicate(tab.id)
      else if (a === 'closeOthers' && tab) this.closeOthers(tab.id)
      else if (a === 'close' && tab) this.close(tab.id)
      else if (a === 'reopen') this.reopenClosed()
      else if (a === 'newTab') this.create()
      else if (a === 'newPrivate') this.create(undefined, true, true)
    }
    const menu = Menu.buildFromTemplate(
      entries.map((e) =>
        e.separator ? { type: 'separator' as const } : { label: e.label, enabled: e.enabled !== false, click: () => e.action && run(e.action) }
      )
    )
    menu.popup({ window: this.win })
  }

  private showContextMenu(tab: Tab, params: ContextMenuParams): void {
    const wc = tab.view.webContents
    if (wc.isDestroyed()) return
    const lang = this.getLang()
    const tr = (k: Parameters<typeof t>[1]): string => t(lang, k)
    const url = wc.getURL()
    const h = wc.navigationHistory
    const entries = buildPageMenu(
      params,
      {
        canGoBack: h.canGoBack(),
        canGoForward: h.canGoForward(),
        isWebPage: !tab.failedUrl && /^https?:\/\//i.test(url),
        hasCaptured: !tab.incognito && !!this.hooks.hasCaptured?.(tab.id)
      },
      tr
    )
    if (entries.length === 0) return
    const run = (a: MenuAction): void => {
      switch (a.kind) {
        case 'openLink':
          if (isOpenableUrl(a.url)) this.create(a.url, false, tab.incognito === true)
          break
        case 'copyText':
          clipboard.writeText(a.text)
          break
        case 'copyImage':
          wc.copyImageAt(params.x, params.y)
          break
        case 'edit':
          if (a.cmd === 'copy') wc.copy()
          else if (a.cmd === 'cut') wc.cut()
          else wc.paste()
          break
        case 'search':
          this.create(searchUrl(a.text), true, tab.incognito === true)
          break
        case 'back':
          if (h.canGoBack()) h.goBack()
          break
        case 'forward':
          if (h.canGoForward()) h.goForward()
          break
        case 'reload':
          this.reloadTab(tab.id)
          break
        case 'translate':
          void translatePage(wc, 'uz')
          break
        case 'downloadVideo':
          this.hooks.onVideoDownload?.(tab.id, false)
          break
        case 'downloadViaSite':
          this.hooks.onVideoDownload?.(tab.id, true)
          break
      }
    }
    const menu = Menu.buildFromTemplate(
      entries.map((e) =>
        e.separator ? { type: 'separator' as const } : { label: e.label, enabled: e.enabled !== false, click: () => e.action && run(e.action) }
      )
    )
    menu.popup({ window: this.win })
  }

  home(): void {
    this.go(HOME_URL)
  }
}

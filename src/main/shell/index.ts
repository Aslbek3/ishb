import { app, BaseWindow, Menu, WebContentsView, dialog, ipcMain, session, shell, webContents, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import iconPath from '../../../build/icon.png?asset'
import { buildOffer, buildRequest, toQualityEntry } from '../capture/offer'
import { CaptureService } from '../capture'
import { DownloadQueue } from '../download/queue'
import { findDuplicate } from '../download/dedupe'
import { redact, registerDownloadIpc } from '../download/ipc'
import type { QualityRefreshResult, QualityStart } from '../../shared/capture'
import { binariesReady, binPaths, ensureBinaries, recheckEngine } from '../bin/manage'
import { probeEngine, readEngineInfo } from '../bin/probe'
import type { DownloadAddRequest, DownloadTask, EngineInfo, EngineMode } from '../../shared/download'
import { installAdblockOnly, installWebRequest } from '../webRequest'
import { COSMETIC_CSS } from '../adblock/cosmetic'
import { cleanStaleCookiesSync, collectCookies } from '../ytdlp/cookies'
import { YtdlpFlow } from '../ytdlp/flow'
import { ytdlpSpawner, type PageEnv } from '../ytdlp/pageJob'
import type { Bins } from '../download/types'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { is } from '@electron-toolkit/utils'
import { JsonStore } from '../store'
import { t, type I18nKey } from '../../shared/i18n'
import { INCOGNITO_PARTITION, TabManager, type SessionTab } from './tabs'
import { computeSuggestions } from './suggest'
import { registerPlayer } from '../player'
import { BrowseHistory } from './browseHistory'
import { HOME_URL, isOpenableUrl, searchUrl } from './urls'
import { buildChromeUserAgent } from '../ua'
import {
  BOOKMARKS_HEIGHT,
  DEFAULT_SETTINGS,
  TABS_HEIGHT,
  TOOLBAR_HEIGHT,
  type Bookmark,
  type BinInfo,
  type HistoryItem,
  type InternalPage,
  type ModalMessage,
  type SettingsView,
  type Settings,
  type ShellState,
  type TranslateLang
} from '../../shared/types'

export function createShell(): BaseWindow {
  const settings = new JsonStore<Settings>('settings', DEFAULT_SETTINGS)
  const bookmarks = new JsonStore<Bookmark[]>('bookmarks', [])
  const history = new JsonStore<HistoryItem[]>('history', [])
  const browse = new BrowseHistory()
  app.on('before-quit', () => browse.flush())

  const win = new BaseWindow({ width: 1280, height: 820, show: false, autoHideMenuBar: true, icon: iconPath })

  const chrome = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  chrome.webContents.setUserAgent(buildChromeUserAgent())
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  chrome.webContents.on('will-navigate', (e) => e.preventDefault())

  let barOpen = false
  let playerFs = false // ichki pleyer to'liq ekranda: tab paneli yashirin
  const chromeHeight = (): number =>
    playerFs ? 0 : TABS_HEIGHT + TOOLBAR_HEIGHT + (barOpen ? BOOKMARKS_HEIGHT : 0)

  const layoutChrome = (): void => {
    const { width } = win.getContentBounds()
    chrome.setBounds({ x: 0, y: 0, width, height: chromeHeight() })
    tabs.setChromeHeight(chromeHeight())
  }

  const state = (): ShellState => ({
    tabs: tabs.list(),
    activeId: tabs.active?.id ?? -1,
    ...tabs.nav(),
    bookmarks: bookmarks.get(),
    lang: settings.get().lang
  })
  const push = (): void => {
    if (!chrome.webContents.isDestroyed()) chrome.webContents.send('shell:state', state())
  }

  // Standart papka: Videos\Oqim. Mavjud bo'lmasa yaratiladi (queue.add ham yuklashdan oldin yaratadi).
  const defaultDir = (): string => join(app.getPath('videos'), 'Oqim')
  try {
    mkdirSync(defaultDir(), { recursive: true })
  } catch {
    /* disk/ruxsat: yuklash paytida xato ko'rsatiladi */
  }
  let dirWarning: string | null = null
  // yuklash papkasi o'chib ketgan/ulanmagan bo'lsa: ogohlantirish va standart papkaga qaytish
  const checkDir = (): void => {
    const d = settings.get().downloadDir
    if (!d) return
    let ok = false
    try {
      ok = statSync(d).isDirectory()
    } catch {
      ok = false
    }
    if (ok) return
    dirWarning = d
    settings.set({ ...settings.get(), downloadDir: null })
    broadcast('settings:warn', d)
  }

  const loadRenderer = (wc: WebContents, page: string, query: Record<string, string> = {}): void => {
    const q = { page, ...query }
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) void wc.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/?${new URLSearchParams(q).toString()}`)
    else void wc.loadFile(join(__dirname, '../renderer/index.html'), { query: q })
  }

  // Sifat oynasi / birinchi ochilish (butun oyna) va pastki burchak indikatori: alohida shaffof ko'rinishlar
  const makeOverlayView = (page: string): WebContentsView => {
    const v = new WebContentsView({
      webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    loadRenderer(v.webContents, page)
    v.setVisible(false)
    return v
  }
  const modal = makeOverlayView('modal')
  const indicator = makeOverlayView('indicator')
  // Manzil satri tavsiyalari: manzil satri ostidagi shaffof ko'rinish (chrome ko'rinishi past, ro'yxat sig'maydi)
  const suggestView = makeOverlayView('suggest')
  let suggestShown = false
  let modalShown = false
  let indicatorShown = false
  let pendingModal: ModalMessage | null = null
  const uiContents = (): WebContents[] =>
    [chrome.webContents, modal.webContents, indicator.webContents, ...tabs.internalContents()].filter((w) => !w.isDestroyed())
  const broadcast = (channel: string, payload: unknown): void => {
    for (const w of uiContents()) w.send(channel, payload)
  }
  const layoutOverlays = (): void => {
    const { width, height } = win.getContentBounds()
    modal.setBounds({ x: 0, y: 0, width, height })
    indicator.setBounds({ x: Math.max(0, width - 316), y: Math.max(0, height - 92), width: 300, height: 76 })
  }
  // Tab almashganda yangi tab view'i ustiga chiqib qoladi — qayta tepaga ko'taramiz
  const raise = (): void => {
    if (indicatorShown) win.contentView.addChildView(indicator)
    if (suggestShown) win.contentView.addChildView(suggestView)
    if (modalShown) win.contentView.addChildView(modal)
  }
  const hideSuggest = (): void => {
    if (!suggestShown) return
    suggestShown = false
    suggestView.setVisible(false)
    if (!suggestView.webContents.isDestroyed()) suggestView.webContents.send('suggest:data', null)
  }
  const showModal = (m: ModalMessage): void => {
    pendingModal = m
    modalShown = true
    layoutOverlays()
    modal.setVisible(true)
    raise()
    modal.webContents.focus()
    if (!modal.webContents.isLoading()) modal.webContents.send('modal:show', m)
  }
  const hideModal = (): void => {
    pendingModal = null
    modalShown = false
    modal.setVisible(false)
    if (!win.isDestroyed()) tabs.active?.view.webContents.focus()
  }
  const setIndicator = (show: boolean): void => {
    if (show === indicatorShown) return
    indicatorShown = show
    indicator.setVisible(show)
    if (show) {
      layoutOverlays()
      raise()
    }
  }

  const SAFE_PERMS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock'])
  const capture = new CaptureService(session.defaultSession, () => settings.get().lang)
  const adblockOn = (): boolean => settings.get().adblock !== false
  installWebRequest(session.defaultSession, capture.sniffer, adblockOn)
  // Maxfiy tablar: xotiradagi session; ushlagichsiz (hujjat: ish.md), reklama bloklash va ruxsatlar bir xil
  const privSes = session.fromPartition(INCOGNITO_PARTITION)
  installAdblockOnly(privSes, adblockOn)
  privSes.setPermissionRequestHandler((_wc, perm, cb) => cb(SAFE_PERMS.has(perm)))
  privSes.setPermissionCheckHandler((_wc, perm) => SAFE_PERMS.has(perm))
  // Ruxsatlar sukut bo'yicha rad etiladi (bildirishnoma, geolokatsiya, kamera va h.k.); faqat zararsizlari ruxsat
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(SAFE_PERMS.has(perm)))
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => SAFE_PERMS.has(perm))
  ipcMain.handle('adblock:get', () => adblockOn())
  ipcMain.handle('adblock:set', (_e, on: unknown) => {
    settings.set({ ...settings.get(), adblock: on !== false })
    return adblockOn()
  })
  // Faqat e2e testlar uchun (test/e2e.mjs): ushlagich holatini main-process'dan o'qish.
  if (process.env['OQIM_E2E']) Object.assign(globalThis, {
      __capture: capture,
      __queueList: () => queue.list(),
      __tabs: () => tabs,
      __ytdlpOpen: (force?: boolean) => {
        const id = tabs.active?.id
        if (id != null && !tabs.activeInternal) flow.open(id, force === true)
      },
      __webContents: webContents,
      __ui: () => ({ modalShown, indicatorShown, modal: modal.getBounds(), indicator: indicator.getBounds(), win: win.getContentBounds() })
    })
  // yt-dlp sahifa rejimi: cookie fayllari userData/tmp, to'liq chiqish userData/logs
  const pageTmp = join(app.getPath('userData'), 'tmp')
  cleanStaleCookiesSync(pageTmp)
  const pageEnv = (bins: Bins): PageEnv => ({
    spawn: ytdlpSpawner(bins.ytdlp),
    getCookies: (url) => collectCookies(session.defaultSession, url),
    tmpDir: pageTmp,
    logDir: join(app.getPath('userData'), 'logs')
  })
  // ffmpeg ishlaydimi (video+audio birlashtirish mumkinmi)
  const canMerge = (): boolean => {
    const m = settings.get().engineMode ?? 'auto'
    return m === 'js' ? false : m === 'ffmpeg' ? true : readEngineInfo()?.remuxEngine !== 'js'
  }
  const queue = new DownloadQueue({
    file: join(app.getPath('userData'), 'downloads.json'),
    getSettings: () => {
      checkDir()
      return settings.get()
    },
    defaultDir,
    ensureBins: (cb) => ensureBinaries(cb, undefined, { engineMode: settings.get().engineMode }),
    refreshContext: (task) => capture.refreshContext(task.tabId, task.url),
    pageEnv
  })
  queue.load()
  app.on('before-quit', () => queue.saveNow())
  registerDownloadIpc(queue, () => uiContents())
  const sessionFile = join(app.getPath('userData'), 'session.json')
  const sessionOn = process.env['OQIM_TEST'] !== '1'
  let sessionClosing = false
  let sessionTimer: NodeJS.Timeout | null = null
  const saveSession = (): void => {
    if (!sessionOn || sessionClosing) return
    try {
      const tmp = `${sessionFile}.tmp`
      writeFileSync(tmp, JSON.stringify(tabs.sessionSnapshot()), 'utf8')
      renameSync(tmp, sessionFile)
    } catch {
      /* disk xatosi: keyingi safar */
    }
  }
  const loadSession = (): { tabs: SessionTab[]; active: number } | null => {
    try {
      const p = JSON.parse(readFileSync(sessionFile, 'utf8')) as { tabs?: unknown; active?: unknown }
      if (!Array.isArray(p.tabs)) return null
      const list = p.tabs
        .filter((x): x is SessionTab => !!x && typeof x.url === 'string' && isOpenableUrl(x.url))
        .slice(0, 30)
      return { tabs: list, active: typeof p.active === 'number' && p.active >= 0 && p.active < list.length ? p.active : 0 }
    } catch {
      return null
    }
  }
  const onTabsChanged = (): void => {
    push()
    if (sessionOn && !sessionTimer) {
      sessionTimer = setTimeout(() => {
        sessionTimer = null
        saveSession()
      }, 2000)
    }
  }
  const tabs = new TabManager(win, () => settings.get().lang, onTabsChanged, {
    hasCaptured: (id) => capture.sniffer.list(id).length > 0,
    onVideoDownload: (id, viaSite) => {
      if (modalShown) return
      const entries = capture.sniffer.list(id)
      if (!viaSite && entries.length) capture.onOpen(id, entries)
      else flow.open(id)
    },
    onCreated: (id, wc) => capture.attach(id, wc),
    onClosed: (id) => capture.detach(id),
    onSwitched: () => raise(),
    onVisit: (url, title) => browse.record(url, title),
    onTitle: (url, title) => browse.updateTitle(url, title),
    cosmeticCss: () => (adblockOn() ? COSMETIC_CSS : null),
    loadInternal: (wc, page, id) => loadRenderer(wc, page, id ? { id } : {})
  })
  win.contentView.addChildView(chrome)
  win.contentView.addChildView(modal)
  win.contentView.addChildView(indicator)
  win.contentView.addChildView(suggestView)
  win.on('close', () => {
    if (sessionTimer) clearTimeout(sessionTimer)
    saveSession()
    sessionClosing = true
  })
  win.on('resize', () => {
    layoutChrome()
    layoutOverlays()
  })
  win.on('maximize', () => {
    layoutChrome()
    layoutOverlays()
  })

  ipcMain.handle('shell:state', () => state())
  ipcMain.on('nav:go', (_e, input: string) => tabs.go(String(input)))
  ipcMain.on('nav:back', () => tabs.back())
  ipcMain.on('nav:forward', () => tabs.forward())
  ipcMain.on('nav:reload', () => tabs.reload())
  ipcMain.on('tab:new', () => tabs.create())
  ipcMain.on('tab:close', (_e, id: number) => tabs.close(id))
  ipcMain.on('tab:switch', (_e, id: number) => tabs.switchTo(id))
  ipcMain.on('tab:new-private', () => tabs.create(undefined, true, true))
  ipcMain.on('tab:move', (e, id: unknown, to: unknown) => {
    if (e.sender.id === chrome.webContents.id && typeof id === 'number' && typeof to === 'number') tabs.move(id, to)
  })
  ipcMain.on('tab:menu', (e, id: unknown) => {
    if (e.sender.id === chrome.webContents.id) tabs.showTabMenu(typeof id === 'number' ? id : null)
  })
  // ---------- manzil satri tavsiyalari ----------
  ipcMain.handle('suggest:query', (e, text: unknown) => {
    if (e.sender.id !== chrome.webContents.id || typeof text !== 'string') return []
    const lang = settings.get().lang
    return computeSuggestions(text.slice(0, 300), browse.get().slice(0, 2000), bookmarks.get(), t(lang, 'suggest.search'), searchUrl)
  })
  ipcMain.on('suggest:show', (e, raw: unknown) => {
    if (e.sender.id !== chrome.webContents.id) return
    const r = raw as { items?: unknown; selected?: unknown; x?: unknown; y?: unknown; width?: unknown } | null
    if (!r || !Array.isArray(r.items) || r.items.length === 0 || r.items.length > 10) return hideSuggest()
    const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
    const { width: ww, height: wh } = win.getContentBounds()
    const x = Math.max(0, Math.round(num(r.x, 0)))
    const y = Math.max(0, Math.round(num(r.y, TABS_HEIGHT + TOOLBAR_HEIGHT)))
    const w = Math.max(240, Math.min(Math.round(num(r.width, 600)), ww - x))
    const h = Math.min(r.items.length * 46 + 16, wh - y)
    suggestView.setBounds({ x, y, width: w, height: h })
    suggestShown = true
    suggestView.setVisible(true)
    win.contentView.addChildView(suggestView)
    raise()
    suggestView.webContents.send('suggest:data', { items: r.items, selected: num(r.selected, 0) })
  })
  ipcMain.on('suggest:hide', (e) => {
    if (e.sender.id === chrome.webContents.id) hideSuggest()
  })
  ipcMain.on('suggest:pick', (e, url: unknown) => {
    if (e.sender.id !== suggestView.webContents.id || typeof url !== 'string') return
    hideSuggest()
    tabs.go(url)
    if (!chrome.webContents.isDestroyed()) chrome.webContents.send('suggest:picked')
  })
  ipcMain.on('nav:home', () => tabs.home())
  ipcMain.handle('browse:get', () => browse.get())
  ipcMain.handle('browse:remove', (_e, id: unknown) => {
    if (typeof id === 'string') browse.remove(id)
  })
  ipcMain.handle('browse:clear', () => browse.clear())
  ipcMain.on('tab:translate', (_e, lang: TranslateLang) => {
    if (['uz', 'ru', 'en', 'orig'].includes(lang)) void tabs.translateActive(lang)
  })
  // Toolbar tugmalari ostidagi tizim menyusi (chrome ko'rinishi past, HTML ro'yxat sig'maydi)
  ipcMain.on('ui:menu', (e, kind: unknown, x: unknown, y: unknown) => {
    if (e.sender.id !== chrome.webContents.id || kind !== 'translate') return
    const lang = settings.get().lang
    const disabled = !tabs.active || tabs.activeInternal
    const item = (l: TranslateLang): Electron.MenuItemConstructorOptions => ({
      label: t(lang, `nav.translate.${l}` as I18nKey),
      enabled: !disabled,
      click: () => void tabs.translateActive(l)
    })
    const menu = Menu.buildFromTemplate([item('uz'), item('ru'), item('en'), { type: 'separator' }, item('orig')])
    menu.popup({ window: win, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) })
  })
  ipcMain.on('bookmark:toggle', () => {
    const tab = tabs.active
    if (!tab || tabs.activeInternal || tab.incognito) return
    const url = tabs.displayUrl(tab)
    if (!url) return
    const list = bookmarks.get()
    const existing = list.find((b) => b.url === url)
    bookmarks.set(
      existing
        ? list.filter((b) => b.id !== existing.id)
        : [...list, { id: randomUUID(), title: tab.title || url, url }]
    )
    push()
  })
  ipcMain.on('bookmark:remove', (_e, id: string) => {
    bookmarks.set(bookmarks.get().filter((b) => b.id !== id))
    push()
  })
  ipcMain.on('bookmark:open', (_e, url: string) => tabs.go(String(url)))
  ipcMain.on('ui:bookmarks-bar', (_e, open: boolean) => {
    barOpen = !!open
    layoutChrome()
  })
  ipcMain.handle('engine:get', () => readEngineInfo())
  // Ishga tushganda ffmpeg/ffprobe ishlashini tekshiramiz (binarlar bor bo'lsa); natija engine.json da
  const sendEngine = (info: EngineInfo | null): void => {
    broadcast('engine:info', info)
  }
  ipcMain.handle('engine:getMode', () => settings.get().engineMode)
  ipcMain.handle('engine:setMode', (_e, mode: unknown) => {
    const m: EngineMode = mode === 'js' || mode === 'ffmpeg' ? mode : 'auto'
    settings.set({ ...settings.get(), engineMode: m })
    return m
  })
  ipcMain.handle('engine:recheck', async () => {
    const info = await recheckEngine((e) => broadcast('download:binaries', e))
    sendEngine(info)
    return info
  })
  void binariesReady().then(async (ready) => {
    if (!ready || settings.get().engineMode === 'js') return
    const info = await probeEngine(binPaths())
    sendEngine(info)
  })
  ipcMain.handle('settings:get', () => settings.get())

  // ---------- ichki sahifalar, sifat oynasi, indikator ----------
  const INTERNAL: InternalPage[] = ['downloads', 'history', 'settings', 'player']
  ipcMain.on('ui:open-internal', (_e, page: unknown, id: unknown) => {
    if (INTERNAL.includes(page as InternalPage)) tabs.openInternal(page as InternalPage, typeof id === 'string' ? id : undefined)
  })
  // Takror yuklashni oldini olish: bir xil video yuklangan bo'lsa pleyerda, yuklanayotgan bo'lsa Yuklashlar tabida ko'rsatiladi
  const openExisting = (t: DownloadTask): void => {
    if (t.status === 'done' && history.get().some((h) => h.id === t.id)) tabs.openInternal('player', t.id)
    else tabs.openInternal('downloads')
  }
  const addDeduped = (req: DownloadAddRequest, allowDuplicate = false): DownloadTask => {
    const dup = allowDuplicate ? undefined : findDuplicate(queue.list(), req)
    if (dup) {
      openExisting(dup)
      return dup
    }
    return queue.add(req)
  }
  const flow = new YtdlpFlow({
    show: showModal,
    hide: hideModal,
    tabInfo: (id) => tabs.infoOf(id),
    captured: (id) => capture.sniffer.list(id).slice(-5).map((e) => e.requestHeaders),
    userAgent: () => buildChromeUserAgent(),
    bins: () => ensureBinaries((e) => broadcast('download:binaries', e), undefined, { engineMode: settings.get().engineMode }),
    env: pageEnv,
    canMerge,
    add: (req) => addDeduped(req),
    looksLikeVideo: (id) => capture.looksLikeVideo(id)
  })
  ipcMain.on('modal:close', () => {
    hideModal()
    flow.cancel()
  })
  capture.onYtdlp = (tabId) => {
    if (!modalShown) flow.open(tabId)
  }
  ipcMain.on('ytdlp:open', (e, force: unknown) => {
    // faqat xato oynasidagi "Qayta urinish" / "Baribir urinish" (modal) dan; "baribir" video belgisi tekshiruvini o'tkazib yuboradi
    if (e.sender.id !== modal.webContents.id) return
    const id = tabs.active?.id
    if (id != null && !tabs.activeInternal) flow.open(id, force === true)
  })
  ipcMain.handle('ytdlp:start', (e, raw: unknown) => {
    if (e.sender.id !== modal.webContents.id) return null
    const task = flow.start(raw)
    return task ? redact(task) : null
  })
  ipcMain.on('ytdlp:open-site', (e) => {
    if (e.sender.id !== modal.webContents.id) return
    const site = flow.siteUrl()
    hideModal()
    flow.cancel()
    if (site) tabs.create(site)
  })
  ipcMain.handle('modal:pending', () => pendingModal)
  capture.onOpen = (tabId, entries) => {
    if (modalShown) return
    const info = tabs.infoOf(tabId)
    let host = ''
    try {
      host = new URL(info?.url ?? '').hostname
    } catch {
      host = ''
    }
    showModal({ kind: 'quality', offer: buildOffer(tabId, info?.title || host, info?.url ?? '', entries, (req) => findDuplicate(queue.list(), req)) })
  }
  ipcMain.handle('quality:start', (e, raw: unknown) => {
    if (e.sender.id !== modal.webContents.id) return null
    const r = raw as Partial<QualityStart> | null
    if (!r || typeof r.entryId !== 'string' || typeof r.tabId !== 'number') return null
    const sel: QualityStart = {
      tabId: r.tabId,
      entryId: r.entryId,
      optionIdx: Number(r.optionIdx) || 0,
      audioIdx: typeof r.audioIdx === 'number' ? r.audioIdx : null,
      force: r.force === true,
      allowDuplicate: r.allowDuplicate === true
    }
    const entry = capture.entryById(sel.tabId, sel.entryId)
    if (!entry || (entry.drm && !sel.force)) return null
    const info = tabs.infoOf(sel.tabId)
    const req = buildRequest(entry, sel, info?.title ?? '', info?.url ?? '')
    if (!req) return null
    const task = addDeduped(req, sel.allowDuplicate)
    hideModal()
    return redact(task)
  })
  ipcMain.handle('quality:refresh', async (e, raw: unknown): Promise<QualityRefreshResult> => {
    if (e.sender.id !== modal.webContents.id) return { ok: false, error: 'forbidden' }
    const r = raw as { tabId?: unknown; entryId?: unknown } | null
    if (!r || typeof r.entryId !== 'string' || typeof r.tabId !== 'number') return { ok: false, error: 'bad request' }
    const res = await capture.refreshEntry(r.tabId, r.entryId)
    const info = tabs.infoOf(r.tabId)
    return res.ok ? { ok: true, entry: toQualityEntry(res.entry, (q) => findDuplicate(queue.list(), q), info?.title ?? '', info?.url ?? '') } : res
  })
  queue.on('progress', (ev: { id: string; status: string }) => {
    setIndicator(queue.list().some((x) => x.status === 'active' || x.status === 'queued'))
    if (ev.status === 'done' || ev.status === 'cancelled') recordHistory(ev.id)
  })

  // ---------- tarix (100 tagacha) ----------
  const recordHistory = (id: string): void => {
    const t = queue.get(id)
    if (!t || (t.status !== 'done' && t.status !== 'cancelled')) return
    const item: HistoryItem = {
      id: t.id,
      title: t.title || t.url,
      url: t.pageUrl || t.url,
      filePath: t.status === 'done' ? t.outputPath : null,
      createdAt: Date.now(),
      status: t.status
    }
    history.set([item, ...history.get().filter((h) => h.id !== id)].slice(0, 100))
  }
  ipcMain.handle('history:get', () => history.get())
  const historyFile = (id: unknown): string | null => {
    const h = history.get().find((x) => x.id === id)
    return h?.filePath && existsSync(h.filePath) ? h.filePath : null
  }
  ipcMain.handle('history:open-folder', (_e, id: unknown) => {
    const h = history.get().find((x) => x.id === id)
    if (!h?.filePath) return false
    const exists = existsSync(h.filePath)
    if (exists) shell.showItemInFolder(h.filePath)
    else void shell.openPath(join(h.filePath, '..'))
    return exists
  })
  ipcMain.handle('history:open-external', async (_e, id: unknown) => {
    const file = historyFile(id)
    return file ? (await shell.openPath(file)) === '' : false
  })
  // Ichki pleyer (oqim-media protokoli, subtitr, remux, sozlamalar): src/main/player/
  registerPlayer({
    win,
    history: () => history.get(),
    downloadDir: () => settings.get().downloadDir ?? defaultDir(),
    setFullscreen: (on) => {
      playerFs = on
      chrome.setVisible(!on)
      win.setFullScreen(on)
      layoutChrome()
    }
  })

  // ---------- sozlamalar ----------
  const view = (): SettingsView => {
    checkDir()
    const s0 = settings.get()
    return { ...s0, effectiveDir: s0.downloadDir ?? defaultDir(), dirWarning }
  }
  ipcMain.handle('settings:full', view)
  ipcMain.handle('settings:save', (_e, patch: unknown) => {
    const p = (patch ?? {}) as { fileTemplate?: unknown; speedLimitKBps?: unknown; restoreSession?: unknown }
    if (typeof p.restoreSession === 'boolean') settings.set({ ...settings.get(), restoreSession: p.restoreSession })
    if ('speedLimitKBps' in p) {
      const v = p.speedLimitKBps
      if (v === null) settings.set({ ...settings.get(), speedLimitKBps: null })
      else if (typeof v === 'number' && Number.isInteger(v) && v >= 50 && v <= 1_000_000) settings.set({ ...settings.get(), speedLimitKBps: v })
    }
    if (typeof p.fileTemplate === 'string') {
      const tpl = p.fileTemplate.trim().slice(0, 120)
      settings.set({ ...settings.get(), fileTemplate: /\{(sayt|sarlavha|sana)\}/.test(tpl) ? tpl : DEFAULT_SETTINGS.fileTemplate })
    }
    return view()
  })
  ipcMain.handle('settings:choose-dir', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: view().effectiveDir })
    if (!r.canceled && r.filePaths[0]) {
      dirWarning = null
      settings.set({ ...settings.get(), downloadDir: r.filePaths[0] })
    }
    return view()
  })
  ipcMain.handle('settings:reset-dir', () => {
    dirWarning = null
    settings.set({ ...settings.get(), downloadDir: null })
    return view()
  })
  let ytVersion: { mtime: number; version: string | null } | null = null
  ipcMain.handle('bin:info', async (): Promise<BinInfo> => {
    const yt = binPaths().ytdlp
    const present = existsSync(yt)
    let version: string | null = null
    if (present) {
      const mtime = statSync(yt).mtimeMs
      if (ytVersion?.mtime === mtime) version = ytVersion.version
      else {
        version = await new Promise<string | null>((resolve) =>
          execFile(yt, ['--version'], { timeout: 15000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim() || null))
        )
        ytVersion = { mtime, version }
      }
    }
    return { ytdlp: { present, version }, engine: readEngineInfo() }
  })

  // ---------- birinchi ochilish ----------
  ipcMain.on('ui:firstrun', () => showModal({ kind: 'firstrun' }))
  ipcMain.on('ui:firstrun-ack', () => {
    settings.set({ ...settings.get(), firstRunAck: true })
    hideModal()
  })

  loadRenderer(chrome.webContents, 'chrome')
  layoutOverlays()
  // Birinchi ochilishda "Diqqat" eslatmasi o'zi chiqadi. Faqat testlarda (OQIM_TEST=1) o'chiriladi; e2e uni alohida yoqib tekshiradi.
  if (!settings.get().firstRunAck && process.env['OQIM_TEST'] !== '1') showModal({ kind: 'firstrun' })

  layoutChrome()
  const restored = settings.get().restoreSession !== false && sessionOn ? loadSession() : null
  if (restored && restored.tabs.length > 0) restored.tabs.forEach((x, i) => tabs.create(x.url, i === restored.active))
  else tabs.create(HOME_URL)
  win.show()
  return win
}

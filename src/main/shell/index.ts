import { app, BaseWindow, Menu, WebContentsView, dialog, ipcMain, net, protocol, session, shell, webContents, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import iconPath from '../../../build/icon.png?asset'
import { buildOffer, buildRequest, toQualityEntry } from '../capture/offer'
import { CaptureService } from '../capture'
import { DownloadQueue } from '../download/queue'
import { redact, registerDownloadIpc } from '../download/ipc'
import type { QualityRefreshResult, QualityStart } from '../../shared/capture'
import { binariesReady, binPaths, ensureBinaries, recheckEngine } from '../bin/manage'
import { probeEngine, readEngineInfo } from '../bin/probe'
import type { EngineInfo, EngineMode } from '../../shared/download'
import { installWebRequest } from '../webRequest'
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
import { TabManager } from './tabs'
import { BrowseHistory } from './browseHistory'
import { HOME_URL } from './urls'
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
  const chromeHeight = (): number =>
    TABS_HEIGHT + TOOLBAR_HEIGHT + (barOpen ? BOOKMARKS_HEIGHT : 0)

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
    if (modalShown) win.contentView.addChildView(modal)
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

  const capture = new CaptureService(session.defaultSession, () => settings.get().lang)
  const adblockOn = (): boolean => settings.get().adblock !== false
  installWebRequest(session.defaultSession, capture.sniffer, adblockOn)
  // Ruxsatlar sukut bo'yicha rad etiladi (bildirishnoma, geolokatsiya, kamera va h.k.); faqat zararsizlari ruxsat
  const SAFE_PERMS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock'])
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
  const tabs = new TabManager(win, () => settings.get().lang, push, {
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
    if (!tab || tabs.activeInternal) return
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
  const flow = new YtdlpFlow({
    show: showModal,
    hide: hideModal,
    tabInfo: (id) => tabs.infoOf(id),
    captured: (id) => capture.sniffer.list(id).slice(-5).map((e) => e.requestHeaders),
    userAgent: () => buildChromeUserAgent(),
    bins: () => ensureBinaries((e) => broadcast('download:binaries', e), undefined, { engineMode: settings.get().engineMode }),
    env: pageEnv,
    canMerge,
    add: (req) => queue.add(req)
  })
  ipcMain.on('modal:close', () => {
    hideModal()
    flow.cancel()
  })
  capture.onYtdlp = (tabId) => {
    if (!modalShown) flow.open(tabId)
  }
  ipcMain.on('ytdlp:open', (e) => {
    // toolbar (chrome) yoki xato oynasidagi "Qayta urinish" (modal) dan
    if (e.sender.id !== chrome.webContents.id && e.sender.id !== modal.webContents.id) return
    const id = tabs.active?.id
    if (id != null && !tabs.activeInternal) flow.open(id)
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
    showModal({ kind: 'quality', offer: buildOffer(tabId, info?.title || host, info?.url ?? '', entries) })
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
      force: r.force === true
    }
    const entry = capture.entryById(sel.tabId, sel.entryId)
    if (!entry || (entry.drm && !sel.force)) return null
    const info = tabs.infoOf(sel.tabId)
    const req = buildRequest(entry, sel, info?.title ?? '', info?.url ?? '')
    if (!req) return null
    const task = queue.add(req)
    hideModal()
    return redact(task)
  })
  ipcMain.handle('quality:refresh', async (e, raw: unknown): Promise<QualityRefreshResult> => {
    if (e.sender.id !== modal.webContents.id) return { ok: false, error: 'forbidden' }
    const r = raw as { tabId?: unknown; entryId?: unknown } | null
    if (!r || typeof r.entryId !== 'string' || typeof r.tabId !== 'number') return { ok: false, error: 'bad request' }
    const res = await capture.refreshEntry(r.tabId, r.entryId)
    return res.ok ? { ok: true, entry: toQualityEntry(res.entry) } : res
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
  // Ichki pleyer: oqim-media://file/<tarix id> — faqat tarixdagi mavjud fayllar, Range bilan
  protocol.handle('oqim-media', (req) => {
    const file = historyFile(decodeURIComponent(new URL(req.url).pathname.slice(1)))
    if (!file) return new Response('not found', { status: 404 })
    return net.fetch(pathToFileURL(file).toString(), { headers: req.headers, bypassCustomProtocolHandlers: true })
  })

  // ---------- sozlamalar ----------
  const view = (): SettingsView => {
    checkDir()
    const s0 = settings.get()
    return { ...s0, effectiveDir: s0.downloadDir ?? defaultDir(), dirWarning }
  }
  ipcMain.handle('settings:full', view)
  ipcMain.handle('settings:save', (_e, patch: unknown) => {
    const p = (patch ?? {}) as { fileTemplate?: unknown }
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
  tabs.create(HOME_URL)
  win.show()
  return win
}

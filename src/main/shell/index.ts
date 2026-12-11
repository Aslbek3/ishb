import { app, BaseWindow, WebContentsView, ipcMain, session, webContents } from 'electron'
import { CaptureService } from '../capture'
import { DownloadQueue } from '../download/queue'
import { registerDownloadIpc } from '../download/ipc'
import { binariesReady, binPaths, ensureBinaries } from '../bin/manage'
import { probeEngine, readEngineInfo } from '../bin/probe'
import { installWebRequest } from '../webRequest'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { is } from '@electron-toolkit/utils'
import { JsonStore } from '../store'
import { TabManager } from './tabs'
import { buildChromeUserAgent } from '../ua'
import {
  BOOKMARKS_HEIGHT,
  DOWNLOADS_HEIGHT,
  DEFAULT_SETTINGS,
  TABS_HEIGHT,
  TOOLBAR_HEIGHT,
  type Bookmark,
  type HistoryItem,
  type Settings,
  type ShellState,
  type TranslateLang
} from '../../shared/types'

export function createShell(): BaseWindow {
  const settings = new JsonStore<Settings>('settings', DEFAULT_SETTINGS)
  const bookmarks = new JsonStore<Bookmark[]>('bookmarks', [])
  const history = new JsonStore<HistoryItem[]>('history', [])

  const win = new BaseWindow({ width: 1280, height: 820, show: false, autoHideMenuBar: true })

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
  let downloadsOpen = false
  const chromeHeight = (): number =>
    TABS_HEIGHT + TOOLBAR_HEIGHT + (barOpen ? BOOKMARKS_HEIGHT : 0) + (downloadsOpen ? DOWNLOADS_HEIGHT : 0)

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

  const capture = new CaptureService(session.defaultSession, () => settings.get().lang)
  installWebRequest(session.defaultSession, capture.sniffer)
  // Faqat e2e testlar uchun (test/e2e.mjs): ushlagich holatini main-process'dan o'qish.
  if (process.env['OQIM_E2E']) Object.assign(globalThis, { __capture: capture, __webContents: webContents })
  const queue = new DownloadQueue({
    file: join(app.getPath('userData'), 'downloads.json'),
    getSettings: () => settings.get(),
    defaultDir: () => join(app.getPath('downloads'), 'Oqim'),
    ensureBins: (cb) => ensureBinaries(cb),
    refreshContext: (task) => capture.refreshContext(task.tabId, task.url)
  })
  queue.load()
  app.on('before-quit', () => queue.saveNow())
  registerDownloadIpc(queue, () => (chrome.webContents.isDestroyed() ? null : chrome.webContents))
  const tabs = new TabManager(win, () => settings.get().lang, push, {
    onCreated: (id, wc) => capture.attach(id, wc),
    onClosed: (id) => capture.detach(id)
  })
  win.contentView.addChildView(chrome)
  win.on('resize', layoutChrome)
  win.on('maximize', layoutChrome)

  ipcMain.handle('shell:state', () => state())
  ipcMain.on('nav:go', (_e, input: string) => tabs.go(String(input)))
  ipcMain.on('nav:back', () => tabs.back())
  ipcMain.on('nav:forward', () => tabs.forward())
  ipcMain.on('nav:reload', () => tabs.reload())
  ipcMain.on('tab:new', () => tabs.create())
  ipcMain.on('tab:close', (_e, id: number) => tabs.close(id))
  ipcMain.on('tab:switch', (_e, id: number) => tabs.switchTo(id))
  ipcMain.on('tab:translate', (_e, lang: TranslateLang) => {
    if (['uz', 'ru', 'en'].includes(lang)) tabs.translateActive(lang)
  })
  ipcMain.on('bookmark:toggle', () => {
    const tab = tabs.active
    if (!tab) return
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
  ipcMain.on('ui:downloads-bar', (_e, open: boolean) => {
    downloadsOpen = !!open
    layoutChrome()
  })
  ipcMain.handle('engine:get', () => readEngineInfo())
  // Ishga tushganda ffmpeg/ffprobe ishlashini tekshiramiz (binarlar bor bo'lsa); natija engine.json da
  void binariesReady().then(async (ready) => {
    if (!ready) return
    const info = await probeEngine(binPaths())
    if (!chrome.webContents.isDestroyed()) chrome.webContents.send('engine:info', info)
  })
  ipcMain.handle('settings:get', () => settings.get())
  ipcMain.handle('history:get', () => history.get())

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void chrome.webContents.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void chrome.webContents.loadFile(join(__dirname, '../renderer/index.html'))
  }

  layoutChrome()
  tabs.create('https://www.google.com')
  win.show()
  return win
}

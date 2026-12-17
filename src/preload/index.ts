import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { OqimApi, ShellState } from '../shared/types'

function subscribe<T>(channel: string, cb: (v: T) => void): () => void {
  const h = (_e: unknown, v: T): void => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: OqimApi = {
  player: {
    playlist: () => ipcRenderer.invoke('player:playlist'),
    info: (key) => ipcRenderer.invoke('player:info', key),
    pick: () => ipcRenderer.invoke('player:pick'),
    grant: (path) => ipcRenderer.invoke('player:grant', path),
    pathFor: (file) => {
      try {
        return webUtils.getPathForFile(file as File)
      } catch {
        return ''
      }
    },
    subsAuto: (key) => ipcRenderer.invoke('player:subs-auto', key),
    subsPick: () => ipcRenderer.invoke('player:subs-pick'),
    prepare: (key, mode) => ipcRenderer.invoke('player:prepare', key, mode),
    cancelPrepare: () => ipcRenderer.send('player:cancel'),
    saveFrame: (dataUrl, baseName, ask) => ipcRenderer.invoke('player:save-frame', dataUrl, baseName, ask),
    prefsGet: () => ipcRenderer.invoke('player:prefs-get'),
    prefsSet: (patch) => ipcRenderer.send('player:prefs-set', patch),
    posSet: (key, t, d) => ipcRenderer.send('player:pos-set', key, t, d),
    setFullscreen: (on) => ipcRenderer.send('player:fullscreen', on),
    external: (key) => ipcRenderer.invoke('player:external', key),
    folder: (key) => ipcRenderer.invoke('player:folder', key),
    onPrep: (cb) => subscribe('player:prep', cb),
    onFullscreenExit: (cb) => subscribe('player:fs-exit', () => cb())
  },
  getState: () => ipcRenderer.invoke('shell:state'),
  onState: (cb) => {
    const h = (_e: unknown, s: ShellState): void => cb(s)
    ipcRenderer.on('shell:state', h)
    return () => ipcRenderer.removeListener('shell:state', h)
  },
  navigate: (input) => ipcRenderer.send('nav:go', input),
  back: () => ipcRenderer.send('nav:back'),
  forward: () => ipcRenderer.send('nav:forward'),
  reload: () => ipcRenderer.send('nav:reload'),
  newTab: () => ipcRenderer.send('tab:new'),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  switchTab: (id) => ipcRenderer.send('tab:switch', id),
  translate: (lang) => ipcRenderer.send('tab:translate', lang),
  goHome: () => ipcRenderer.send('nav:home'),
  browseHistoryGet: () => ipcRenderer.invoke('browse:get'),
  browseHistoryRemove: (id) => ipcRenderer.invoke('browse:remove', id),
  browseHistoryClear: () => ipcRenderer.invoke('browse:clear'),
  toggleBookmark: () => ipcRenderer.send('bookmark:toggle'),
  removeBookmark: (id) => ipcRenderer.send('bookmark:remove', id),
  openBookmark: (url) => ipcRenderer.send('bookmark:open', url),
  setBookmarksBar: (open) => ipcRenderer.send('ui:bookmarks-bar', open),
  openInternal: (page, id) => ipcRenderer.send('ui:open-internal', page, id),
  onModal: (cb) => subscribe('modal:show', cb),
  modalPending: () => ipcRenderer.invoke('modal:pending'),
  onSettingsWarning: (cb) => subscribe('settings:warn', cb),
  modalClose: () => ipcRenderer.send('modal:close'),
  qualityStart: (req) => ipcRenderer.invoke('quality:start', req),
  refreshQuality: (req) => ipcRenderer.invoke('quality:refresh', req),
  ytdlpOpen: (force) => ipcRenderer.send('ytdlp:open', force === true),
  ytdlpStart: (req) => ipcRenderer.invoke('ytdlp:start', req),
  ytdlpOpenSite: () => ipcRenderer.send('ytdlp:open-site'),
  getSettings: () => ipcRenderer.invoke('settings:full'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  chooseDownloadDir: () => ipcRenderer.invoke('settings:choose-dir'),
  resetDownloadDir: () => ipcRenderer.invoke('settings:reset-dir'),
  showFirstRun: () => ipcRenderer.send('ui:firstrun'),
  ackFirstRun: () => ipcRenderer.send('ui:firstrun-ack'),
  binInfo: () => ipcRenderer.invoke('bin:info'),
  historyGet: () => ipcRenderer.invoke('history:get'),
  openFolder: (id) => ipcRenderer.invoke('history:open-folder', id),
  openExternal: (id) => ipcRenderer.invoke('history:open-external', id),
  engineInfo: () => ipcRenderer.invoke('engine:get'),
  engineRecheck: () => ipcRenderer.invoke('engine:recheck'),
  setEngineMode: (mode) => ipcRenderer.invoke('engine:setMode', mode),
  getEngineMode: () => ipcRenderer.invoke('engine:getMode'),
  getAdblock: () => ipcRenderer.invoke('adblock:get'),
  setAdblock: (on) => ipcRenderer.invoke('adblock:set', on),
  onEngine: (cb) => subscribe('engine:info', cb),
  downloadAdd: (req) => ipcRenderer.invoke('download:add', req),
  downloadList: () => ipcRenderer.invoke('download:list'),
  downloadPause: (id) => ipcRenderer.invoke('download:pause', id),
  downloadResume: (id) => ipcRenderer.invoke('download:resume', id),
  downloadCancel: (id) => ipcRenderer.invoke('download:cancel', id),
  downloadClear: () => ipcRenderer.invoke('download:clear'),
  onDownloadsCleared: (cb) => subscribe('download:cleared', () => cb()),
  popupMenu: (kind, x, y) => ipcRenderer.send('ui:menu', kind, x, y),
  suggestQuery: (text) => ipcRenderer.invoke('suggest:query', text),
  suggestShow: (s) => ipcRenderer.send('suggest:show', s),
  suggestHide: () => ipcRenderer.send('suggest:hide'),
  onSuggestData: (cb) => subscribe('suggest:data', cb),
  suggestPick: (url) => ipcRenderer.send('suggest:pick', url),
  onSuggestPicked: (cb) => subscribe('suggest:picked', () => cb()),
  moveTab: (id, toIndex) => ipcRenderer.send('tab:move', id, toIndex),
  tabMenu: (id) => ipcRenderer.send('tab:menu', id),
  newPrivateTab: () => ipcRenderer.send('tab:new-private'),
  onDownloadProgress: (cb) => subscribe('download:progress', cb),
  onBinaries: (cb) => subscribe('download:binaries', cb)
}

contextBridge.exposeInMainWorld('oqim', api)

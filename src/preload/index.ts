import { contextBridge, ipcRenderer } from 'electron'
import type { OqimApi, ShellState } from '../shared/types'

const api: OqimApi = {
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
  toggleBookmark: () => ipcRenderer.send('bookmark:toggle'),
  removeBookmark: (id) => ipcRenderer.send('bookmark:remove', id),
  openBookmark: (url) => ipcRenderer.send('bookmark:open', url),
  setBookmarksBar: (open) => ipcRenderer.send('ui:bookmarks-bar', open)
}

contextBridge.exposeInMainWorld('oqim', api)

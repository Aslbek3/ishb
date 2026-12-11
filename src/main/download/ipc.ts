import { ipcMain, type WebContents } from 'electron'
import type { DownloadAddRequest, DownloadKind, DownloadSource } from '../../shared/download'
import type { DownloadQueue } from './queue'

const SOURCES: DownloadSource[] = ['net', 'dom', 'manual', 'ytdlp']
const KINDS: DownloadKind[] = ['file', 'hls', 'dash']

function parseAdd(raw: unknown): DownloadAddRequest {
  const r = raw as Partial<DownloadAddRequest> | null
  if (!r || typeof r !== 'object') throw new Error('bad request')
  if (typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url)) throw new Error('bad url')
  if (!SOURCES.includes(r.source as DownloadSource) || !KINDS.includes(r.kind as DownloadKind)) throw new Error('bad source/kind')
  const headers: Record<string, string> = {}
  if (r.headers && typeof r.headers === 'object')
    for (const [k, v] of Object.entries(r.headers)) if (typeof v === 'string') headers[k] = v
  return {
    tabId: Number(r.tabId) || 0,
    source: r.source as DownloadSource,
    url: r.url,
    headers,
    kind: r.kind as DownloadKind,
    quality: r.quality ?? null,
    title: typeof r.title === 'string' ? r.title.slice(0, 300) : '',
    pageUrl: typeof r.pageUrl === 'string' ? r.pageUrl : '',
    contentLength: typeof r.contentLength === 'number' ? r.contentLength : null
  }
}

export function registerDownloadIpc(queue: DownloadQueue, target: () => WebContents | null): void {
  ipcMain.handle('download:add', (_e, req: unknown) => queue.add(parseAdd(req)))
  ipcMain.handle('download:list', () => queue.list())
  ipcMain.handle('download:pause', (_e, id: string) => queue.pause(String(id)))
  ipcMain.handle('download:resume', (_e, id: string) => queue.resume(String(id)))
  ipcMain.handle('download:cancel', (_e, id: string) => queue.cancel(String(id)))
  const forward = (channel: string) => (ev: unknown): void => {
    const wc = target()
    if (wc && !wc.isDestroyed()) wc.send(channel, ev)
  }
  queue.on('progress', forward('download:progress'))
  queue.on('binaries', forward('download:binaries'))
  queue.on('engine', forward('engine:info'))
}

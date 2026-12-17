// Ichki pleyer (main): oqim-media protokoli, ruxsat tokenlari, subtitrlar, remux, sozlamalar, kadr saqlash.
import { app, dialog, ipcMain, protocol, shell, webContents, type BaseWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { execFile } from 'node:child_process'
import { binPaths } from '../bin/manage'
import { readEngineInfo } from '../bin/probe'
import { JsonStore } from '../store'
import {
  DEFAULT_PLAYER_PREFS,
  MEDIA_EXTS,
  SUB_EXTS,
  baseName,
  clamp,
  isMediaName,
  isNativeName,
  isSubName,
  pickSiblingSubtitle,
  subtitleToVtt,
  type MediaInfo,
  type PlayerPrefs,
  type PlaylistItem,
  type PrepareResult,
  type SavedPos,
  type SubsResult
} from '../../shared/player'
import type { HistoryItem } from '../../shared/types'
import { mimeOf, parseRange } from './range'
import { buildRemuxArgs, pickH264Encoder, runRemux, type RemuxJob, type RemuxMode } from './remux'

export interface PlayerDeps {
  win: BaseWindow
  history: () => HistoryItem[]
  downloadDir: () => string
  /** Qobiqni to'liq ekran rejimiga o'tkazadi/qaytaradi (tab paneli yashiriladi) */
  setFullscreen: (on: boolean) => void
}

interface PosStore {
  prefs: PlayerPrefs
  positions: Record<string, SavedPos & { at: number }>
}

const MAX_POSITIONS = 300
const MAX_SUB_BYTES = 5 * 1024 * 1024
const MAX_FRAME_BYTES = 60 * 1024 * 1024

interface Owned {
  path: string
  owner: number
  /** Vaqtincha (remux) fayl — egasi yopilganda o'chiriladi */
  temp: boolean
}

export function registerPlayer(deps: PlayerDeps): void {
  const store = new JsonStore<PosStore>('player', { prefs: DEFAULT_PLAYER_PREFS, positions: {} })
  /** Foydalanuvchi tanlagan fayllar (token -> yo'l) va tayyorlangan mp4'lar. Faqat shu sessiya. */
  const granted = new Map<string, Owned>()
  const jobs = new Map<number, { job: RemuxJob; key: string }>()
  const watched = new Set<number>()
  let encoderCache: string | null | undefined
  let fsOwner: number | null = null

  const tmpDir = (): string => join(app.getPath('userData'), 'tmp')
  try {
    mkdirSync(tmpDir(), { recursive: true })
    for (const f of readdirSync(tmpDir())) if (f.startsWith('player-')) rmSync(join(tmpDir(), f), { force: true })
  } catch {
    /* tmp yaratib bo'lmadi: remux xato qaytaradi */
  }

  const historyPath = (id: string): string | null => {
    const h = deps.history().find((x) => x.id === id)
    return h?.status === 'done' && h.filePath && existsSync(h.filePath) ? h.filePath : null
  }
  const resolvePath = (key: unknown): string | null => {
    if (typeof key !== 'string' || !key) return null
    const g = granted.get(key)
    if (g) return existsSync(g.path) ? g.path : null
    return historyPath(key)
  }
  const isFile = (p: string): boolean => {
    try {
      return statSync(p).isFile()
    } catch {
      return false
    }
  }

  const killJob = (id: number): void => {
    const j = jobs.get(id)
    if (j) {
      j.job.kill()
      jobs.delete(id)
    }
  }
  const dropTemps = (owner: number): void => {
    for (const [k, v] of granted) {
      if (v.owner === owner && v.temp) {
        granted.delete(k)
        void rm(v.path, { force: true }).catch(() => undefined)
      }
    }
  }
  const leaveFullscreen = (id: number): void => {
    if (fsOwner === id) {
      fsOwner = null
      deps.setFullscreen(false)
    }
  }
  /** Tab yopilganda: jarayon o'ldiriladi, tmp tozalanadi, to'liq ekrandan chiqiladi. */
  const watch = (wc: WebContents): void => {
    if (watched.has(wc.id)) return
    watched.add(wc.id)
    const id = wc.id
    wc.once('destroyed', () => {
      watched.delete(id)
      killJob(id)
      dropTemps(id)
      leaveFullscreen(id)
    })
  }
  app.on('before-quit', () => {
    for (const id of [...jobs.keys()]) killJob(id)
    for (const v of granted.values()) if (v.temp) rmSync(v.path, { force: true })
  })

  // oqim-media://file/<kalit>: tarix id'si yoki berilgan token. Boshqa yo'l berilmaydi (path traversal yo'q).
  protocol.handle('oqim-media', (req) => {
    const key = decodeURIComponent(new URL(req.url).pathname.slice(1))
    const file = resolvePath(key)
    if (!file) return new Response('not found', { status: 404 })
    let size: number
    try {
      size = statSync(file).size
    } catch {
      return new Response('not found', { status: 404 })
    }
    // net.fetch(file://) Range'ni qo'llamaydi (siljitish ishlamaydi) — 206 javobni o'zimiz beramiz
    const base: Record<string, string> = {
      'Content-Type': mimeOf(file),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*', // canvas'dan kadr olish uchun (crossorigin=anonymous)
      'Cache-Control': 'no-store'
    }
    const r = parseRange(req.headers.get('range'), size)
    if (r.kind === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
    const [start, end, status] = r.kind === 'partial' ? [r.start, r.end, 206] : [0, size - 1, 200]
    const headers: Record<string, string> = { ...base, 'Content-Length': String(size === 0 ? 0 : end - start + 1) }
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    if (size === 0) return new Response(null, { status: 200, headers })
    const body = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream
    return new Response(body, { status, headers })
  })

  const ffmpegOk = (): boolean => {
    const info = readEngineInfo()
    return existsSync(binPaths().ffmpeg) && (info ? info.ffmpeg === 'ok' : true)
  }

  ipcMain.handle('player:playlist', (): PlaylistItem[] =>
    deps
      .history()
      .filter((h) => h.status === 'done' && h.filePath && existsSync(h.filePath))
      .map((h) => ({ id: h.id, title: h.title, name: baseName(h.filePath as string) }))
  )

  ipcMain.handle('player:info', (e, key: unknown): MediaInfo | null => {
    watch(e.sender)
    const file = resolvePath(key)
    if (!file || typeof key !== 'string') return null
    const pos = store.get().positions[file]
    return {
      ok: true,
      key,
      name: basename(file),
      kind: granted.has(key) ? 'file' : 'history',
      native: isNativeName(file),
      ffmpeg: ffmpegOk(),
      resume: pos ? { t: pos.t, d: pos.d } : null
    }
  })

  const grantFile = (wc: WebContents, path: string): { key: string; name: string } | null => {
    if (!path || !isFile(path) || !isMediaName(path)) return null
    watch(wc)
    for (const [k, v] of granted) if (!v.temp && v.path === path && v.owner === wc.id) return { key: k, name: basename(path) }
    const key = `f-${randomUUID()}`
    granted.set(key, { path, owner: wc.id, temp: false })
    return { key, name: basename(path) }
  }
  ipcMain.handle('player:pick', async (e) => {
    const r = await dialog.showOpenDialog(deps.win, {
      properties: ['openFile'],
      filters: [{ name: 'Video / audio', extensions: MEDIA_EXTS }, { name: '*', extensions: ['*'] }]
    })
    return r.canceled || !r.filePaths[0] ? null : grantFile(e.sender, r.filePaths[0])
  })
  ipcMain.handle('player:grant', (e, path: unknown) => (typeof path === 'string' ? grantFile(e.sender, path) : null))

  // ---------- subtitrlar (faqat main orqali o'qiladi) ----------
  const decode = (buf: Buffer): string => {
    const utf = buf.toString('utf8')
    if (!utf.includes('\uFFFD')) return utf
    try {
      return new TextDecoder('windows-1251').decode(buf)
    } catch {
      return buf.toString('latin1')
    }
  }
  const readSub = async (path: string): Promise<SubsResult | null> => {
    try {
      if (!isSubName(path) || statSync(path).size > MAX_SUB_BYTES) return null
      const vtt = subtitleToVtt(path, decode(await readFile(path)))
      return { name: basename(path), vtt }
    } catch {
      return null
    }
  }
  ipcMain.handle('player:subs-auto', async (_e, key: unknown): Promise<SubsResult | null> => {
    const file = resolvePath(key)
    if (!file) return null
    try {
      const sub = pickSiblingSubtitle(readdirSync(dirname(file)), file)
      return sub ? await readSub(join(dirname(file), sub)) : null
    } catch {
      return null
    }
  })
  ipcMain.handle('player:subs-pick', async (): Promise<SubsResult | null> => {
    const r = await dialog.showOpenDialog(deps.win, { properties: ['openFile'], filters: [{ name: 'Subtitr', extensions: SUB_EXTS }] })
    return r.canceled || !r.filePaths[0] ? null : readSub(r.filePaths[0])
  })

  // ---------- remux / transcode ----------
  const h264Encoder = (ffmpeg: string): Promise<string | null> =>
    encoderCache !== undefined
      ? Promise.resolve(encoderCache)
      : new Promise((resolve) =>
          execFile(ffmpeg, ['-hide_banner', '-encoders'], { timeout: 15000, windowsHide: true, maxBuffer: 4 << 20 }, (err, out) => {
            encoderCache = err ? null : pickH264Encoder(String(out))
            resolve(encoderCache)
          })
        )

  ipcMain.handle('player:prepare', async (e, key: unknown, mode: unknown): Promise<PrepareResult> => {
    const wc = e.sender
    watch(wc)
    const input = resolvePath(key)
    if (!input) return { ok: false, reason: 'NOT_FOUND' }
    if (!ffmpegOk()) return { ok: false, reason: 'NO_FFMPEG' }
    const m: RemuxMode = mode === 'transcode' ? 'transcode' : 'copy'
    const ffmpeg = binPaths().ffmpeg
    killJob(wc.id)
    dropTemps(wc.id)
    let enc: string | null = null
    if (m === 'transcode') {
      enc = await h264Encoder(ffmpeg)
      if (!enc) return { ok: false, reason: 'NO_ENCODER' }
    }
    const outKey = `r-${randomUUID()}`
    const out = join(tmpDir(), `player-${outKey}.mp4`)
    const part = `${out}.part`
    try {
      mkdirSync(tmpDir(), { recursive: true })
    } catch {
      /* quyida ffmpeg xato beradi */
    }
    const job = runRemux(ffmpeg, buildRemuxArgs(input, part, m, enc), (pct) => {
      if (!wc.isDestroyed()) wc.send('player:prep', { key: outKey, pct })
    })
    jobs.set(wc.id, { job, key: outKey })
    const r = await job.done
    if (jobs.get(wc.id)?.job === job) jobs.delete(wc.id)
    if (!r.ok) {
      await rm(part, { force: true }).catch(() => undefined)
      return { ok: false, reason: r.cancelled ? 'CANCELLED' : 'FAILED' }
    }
    if (wc.isDestroyed()) {
      await rm(part, { force: true }).catch(() => undefined)
      return { ok: false, reason: 'CANCELLED' }
    }
    await rename(part, out)
    granted.set(outKey, { path: out, owner: wc.id, temp: true })
    return { ok: true, key: outKey }
  })
  ipcMain.on('player:cancel', (e) => killJob(e.sender.id))

  // ---------- kadrni saqlash ----------
  ipcMain.handle('player:save-frame', async (_e, dataUrl: unknown, base: unknown, ask: unknown): Promise<string | null> => {
    if (typeof dataUrl !== 'string' || dataUrl.length > MAX_FRAME_BYTES) return null
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!m) return null
    const stem = String(typeof base === 'string' ? base : 'kadr').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80) || 'kadr'
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`
    let target = join(deps.downloadDir(), `${stem}-${stamp}.png`)
    if (ask === true) {
      const r = await dialog.showSaveDialog(deps.win, { defaultPath: target, filters: [{ name: 'PNG', extensions: ['png'] }] })
      if (r.canceled || !r.filePath) return null
      target = r.filePath
    }
    try {
      mkdirSync(dirname(target), { recursive: true })
      await writeFile(target, Buffer.from(m[1], 'base64'))
      return target
    } catch {
      return null
    }
  })

  // ---------- sozlamalar va joy ----------
  ipcMain.handle('player:prefs-get', (): PlayerPrefs => store.get().prefs)
  ipcMain.on('player:prefs-set', (_e, patch: unknown) => {
    const p = (patch ?? {}) as Partial<PlayerPrefs>
    const cur = store.get().prefs
    store.set({
      ...store.get(),
      prefs: {
        volume: typeof p.volume === 'number' && Number.isFinite(p.volume) ? clamp(p.volume, 0, 1) : cur.volume,
        muted: typeof p.muted === 'boolean' ? p.muted : cur.muted,
        rate: typeof p.rate === 'number' && p.rate >= 0.25 && p.rate <= 4 ? p.rate : cur.rate,
        autoNext: typeof p.autoNext === 'boolean' ? p.autoNext : cur.autoNext
      }
    })
  })
  ipcMain.on('player:pos-set', (_e, key: unknown, t: unknown, d: unknown) => {
    const file = resolvePath(key)
    if (!file || typeof t !== 'number' || typeof d !== 'number' || !Number.isFinite(t) || !Number.isFinite(d)) return
    const positions = { ...store.get().positions, [file]: { t, d, at: Date.now() } }
    const keys = Object.keys(positions)
    if (keys.length > MAX_POSITIONS) {
      keys.sort((a, b) => positions[a].at - positions[b].at)
      for (const k of keys.slice(0, keys.length - MAX_POSITIONS)) delete positions[k]
    }
    store.set({ ...store.get(), positions })
  })

  ipcMain.on('player:fullscreen', (e, on: unknown) => {
    const id = e.sender.id
    if (on === true) {
      fsOwner = id
      deps.setFullscreen(true)
    } else leaveFullscreen(id)
  })
  deps.win.on('leave-full-screen', () => {
    // Foydalanuvchi oynani boshqa yo'l bilan (F11 va h.k.) to'liq ekrandan chiqarsa — pleyer ham chiqadi
    if (fsOwner === null) return
    const id = fsOwner
    fsOwner = null
    deps.setFullscreen(false)
    const wc = webContents.fromId(id)
    if (wc && !wc.isDestroyed()) wc.send('player:fs-exit')
  })

  ipcMain.handle('player:external', async (_e, key: unknown) => {
    const f = resolvePath(key)
    return f ? (await shell.openPath(f)) === '' : false
  })
  ipcMain.handle('player:folder', (_e, key: unknown) => {
    const f = resolvePath(key)
    if (f) shell.showItemInFolder(f)
    return !!f
  })
}

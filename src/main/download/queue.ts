import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { formatSelector, runPageJob, type PageEnv } from '../ytdlp/pageJob'
import { rename, rm } from 'node:fs/promises'
import { ErrorCode, OqimError } from '../../shared/errors'
import {
  DOWNLOAD_MAX_ACTIVE,
  DOWNLOAD_MAX_PER_HOST,
  HOST_COOLDOWN_MS,
  type BinaryProgressEvent,
  type DownloadAddRequest,
  type DownloadProgressEvent,
  type DownloadTask,
  type EngineInfo
} from '../../shared/download'
import type { Settings } from '../../shared/types'
import { runFileJob } from './fileJob'
import { runStreamJob } from './streamJob'
import { runYtdlpNative } from './ytdlpJob'
import { remuxHlsTs } from './remuxJs'
import { assertValidOutput, sniffContainer } from './validate'
import { readEngineInfo } from '../bin/probe'
import { buildOutputPath, ensureFreeSpace, finalizeMedia } from './finalize'
import { isAbort, mapError, removePartial } from './ranged'
import { createDownloadLog, describeHeaders, maskUrl } from './dlog'
import type { Bins, ProgressInfo } from './types'
import { HostGate, hostOf, RateLimiter } from './throttle'

export interface QueueDeps {
  /** downloads.json yo'li (userData) */
  file: string
  getSettings: () => Settings
  /** Yuklash papkasi sozlamada bo'lmasa shu ishlatiladi */
  defaultDir: () => string
  ensureBins: (onProgress: (e: BinaryProgressEvent) => void) => Promise<Bins>
  refreshContext?: (task: DownloadTask) => Promise<{ url: string; headers: Record<string, string> } | null>
  /** Testlar uchun almashtiriladi (standart: haqiqiy ffmpeg) */
  finalize?: typeof finalizeMedia
  /** ffmpeg holati (engine.json); null bo'lsa ffmpeg deb hisoblanadi */
  engine?: () => EngineInfo | null
  ytdlp?: typeof runYtdlpNative
  stream?: typeof runStreamJob
  /** yt-dlp sahifa rejimi (kind: 'page'): spawn, cookie manbasi, tmp/log papkalari */
  pageEnv?: (bins: Bins) => PageEnv
  page?: typeof runPageJob
  /** Bir saytdan bir vaqtda faol vazifalar (standart: DOWNLOAD_MAX_PER_HOST); testlar uchun */
  maxPerHost?: number
}

interface Running {
  ac: AbortController
  reason: 'pause' | 'cancel' | null
}

export class DownloadQueue extends EventEmitter {
  private tasks = new Map<string, DownloadTask>()
  private running = new Map<string, Running>()
  private saveTimer: NodeJS.Timeout | null = null
  private lastEmit = new Map<string, number>()
  private gate: HostGate
  private pumpTimer: NodeJS.Timeout | null = null

  constructor(readonly deps: QueueDeps) {
    super()
    this.gate = new HostGate(deps.maxPerHost ?? DOWNLOAD_MAX_PER_HOST, HOST_COOLDOWN_MS)
  }

  /** Saqlangan navbatni tiklaydi: active → paused. */
  load(): void {
    try {
      const list = JSON.parse(readFileSync(this.deps.file, 'utf8')) as DownloadTask[]
      for (const t of list) {
        if (t.status === 'active') t.status = 'paused'
        t.warnings ??= []
        this.tasks.set(t.id, t)
      }
    } catch {
      /* fayl yo'q yoki buzilgan */
    }
    this.pump()
  }

  list(): DownloadTask[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  get(id: string): DownloadTask | undefined {
    return this.tasks.get(id)
  }

  add(req: DownloadAddRequest): DownloadTask {
    const s = this.deps.getSettings()
    const dir = s.downloadDir ?? this.deps.defaultDir()
    mkdirSync(dir, { recursive: true })
    const now = Date.now()
    const task: DownloadTask = {
      id: randomUUID(),
      tabId: req.tabId,
      source: req.source,
      url: req.url,
      headers: req.headers,
      kind: req.kind,
      quality: req.quality,
      title: req.title,
      pageUrl: req.pageUrl ?? '',
      contentLength: req.contentLength ?? null,
      outputPath: this.uniquePath(buildOutputPath(dir, s.fileTemplate, { pageUrl: req.pageUrl ?? req.url, title: req.title })),
      status: 'queued',
      progress: null,
      bytesDone: 0,
      totalBytes: req.contentLength ?? null,
      speed: 0,
      errorCode: null,
      errorDetail: null,
      warnings: [],
      createdAt: now,
      updatedAt: now
    }
    this.tasks.set(task.id, task)
    this.changed(task, true)
    this.pump()
    return task
  }

  pause(id: string): void {
    const t = this.tasks.get(id)
    if (!t) return
    const r = this.running.get(id)
    if (r) {
      r.reason = 'pause'
      r.ac.abort()
    } else if (t.status === 'queued') {
      t.status = 'paused'
      this.changed(t, true)
    }
  }

  resume(id: string): void {
    const t = this.tasks.get(id)
    if (!t || (t.status !== 'paused' && t.status !== 'failed')) return
    t.status = 'queued'
    t.errorCode = null
    t.errorDetail = null
    this.changed(t, true)
    this.pump()
  }

  cancel(id: string): void {
    const t = this.tasks.get(id)
    if (!t || t.status === 'done' || t.status === 'cancelled') return
    const r = this.running.get(id)
    if (r) {
      r.reason = 'cancel'
      r.ac.abort()
    } else {
      t.status = 'cancelled'
      t.errorCode = ErrorCode.CANCELLED
      this.changed(t, true)
      void removePartial(`${t.outputPath}.part`)
    }
  }

  /** Tugagan, bekor qilingan va xato bergan vazifalarni ro'yxatdan olib tashlaydi (fayllar qoladi, .part o'chadi). */
  clearFinished(): number {
    let n = 0
    for (const t of [...this.tasks.values()]) {
      if (this.running.has(t.id)) continue
      if (t.status !== 'done' && t.status !== 'cancelled' && t.status !== 'failed') continue
      if (t.status === 'failed') void removePartial(`${t.outputPath}.part`)
      this.tasks.delete(t.id)
      this.lastEmit.delete(t.id)
      n++
    }
    if (n) {
      this.emit('cleared')
      this.save()
    }
    return n
  }

  /** Fayl tizimida yo'q bo'lsa ham, boshqa vazifalar band qilgan yo'lni ishlatmaydi. */
  private uniquePath(path: string): string {
    const taken = new Set([...this.tasks.values()].filter((t) => t.status !== 'cancelled').map((t) => t.outputPath))
    if (!taken.has(path)) return path
    const base = path.replace(/ \(\d+\)(\.mp4)$/, '$1').replace(/\.mp4$/, '')
    for (let i = 1; ; i++) {
      const candidate = `${base} (${i}).mp4`
      if (!taken.has(candidate)) return candidate
    }
  }

  // ---------- ichki ----------
  private pump(): void {
    // bir saytdan (hostname) ko'pi bilan DOWNLOAD_MAX_PER_HOST faol vazifa; 429 dan keyin host sovutiladi
    const perHost = new Map<string, number>()
    for (const id of this.running.keys()) {
      const t = this.tasks.get(id)
      if (t) perHost.set(hostOf(t.url), (perHost.get(hostOf(t.url)) ?? 0) + 1)
    }
    let wake: number | null = null
    for (const t of this.list()) {
      if (this.running.size >= DOWNLOAD_MAX_ACTIVE) break
      if (t.status !== 'queued' || this.running.has(t.id)) continue
      const host = hostOf(t.url)
      if (!this.gate.canStart(host, perHost.get(host) ?? 0)) {
        const until = this.gate.coolingUntil(host)
        if (until !== null) wake = wake === null ? until : Math.min(wake, until)
        continue
      }
      perHost.set(host, (perHost.get(host) ?? 0) + 1)
      void this.run(t)
    }
    // sovutish tugagach navbatni qayta ko'ramiz
    if (wake !== null && !this.pumpTimer) {
      this.pumpTimer = setTimeout(() => {
        this.pumpTimer = null
        this.pump()
      }, Math.max(100, wake - Date.now() + 50))
      this.pumpTimer.unref?.()
    }
  }

  /** Sayt cheklov qo'ydi: holat vazifada ko'rinadi; 429 bo'lsa host 60 s sovutiladi (yangi vazifalar boshlanmaydi). */
  private onThrottle(task: DownloadTask, info: { status: number; waitUntil: number | null }): void {
    task.waitUntil = info.waitUntil
    if (info.waitUntil !== null && info.status === 429) this.gate.coolDown(hostOf(task.url))
    this.changed(task, true)
  }

  /** Sozlamadagi tezlik chegarasi (bayt/s) yoki null; har o'qishda yangilanadi. */
  private speedLimit(): number | null {
    const kb = this.deps.getSettings().speedLimitKBps
    return typeof kb === 'number' && kb > 0 ? kb * 1024 : null
  }

  private async run(task: DownloadTask): Promise<void> {
    const r: Running = { ac: new AbortController(), reason: null }
    this.running.set(task.id, r)
    task.status = 'active'
    task.errorCode = null
    task.errorDetail = null
    this.changed(task, true)
    const part = `${task.outputPath}.part`
    // Har urinish uchun to'liq jurnal: <userData>/logs/download-<id>.log
    const dl = createDownloadLog(join(dirname(this.deps.file), 'logs'), task.id)
    task.logFile = dl.path
    dl.write(`boshlandi: kind=${task.kind} source=${task.source} url=${maskUrl(task.url)}`)
    dl.write(`sahifa: ${task.pageUrl ? maskUrl(task.pageUrl) : '-'}`)
    dl.write(`so'rov sarlavhalari (cookie qiymati yashirilgan):\n    ${describeHeaders(task.headers) || '-'}`)
    const onProgress = (p: ProgressInfo): void => {
      task.bytesDone = p.bytesDone
      task.totalBytes = p.totalBytes ?? task.totalBytes
      task.progress = p.progress
      task.speed = p.speed
      this.changed(task)
    }
    try {
      const getBins = (): Promise<Bins> => this.deps.ensureBins((e) => this.emit('binaries', e))
      // Oddiy fayl (mp4/webm) uchun yt-dlp shart emas: vositalar keyin, faqat ffmpeg bilan yakunlashda kerak bo'ladi
      const bins = task.kind === 'file' ? null : await getBins()
      if (r.ac.signal.aborted) throw new DOMException('aborted', 'AbortError')
      mkdirSync(dirname(task.outputPath), { recursive: true })
      if (task.contentLength) await ensureFreeSpace(dirname(task.outputPath), task.contentLength * 2)
      // ffmpeg bloklangan bo'lsa (engine.json) zaxira rejim: yt-dlp native + JS remux
      const info = (this.deps.engine ?? readEngineInfo)()
      this.emit('engine', info)
      const mode = this.deps.getSettings().engineMode ?? 'auto'
      // js — ffmpeg umuman chaqirilmaydi; ffmpeg — majburan ffmpeg (bloklangan bo'lsa ham); auto — probe natijasi
      const useJs = mode === 'js' || (mode === 'auto' && info?.remuxEngine === 'js')
      if (task.kind === 'page') {
        await this.runPage(task, bins as Bins, !useJs, onProgress, r.ac.signal)
        task.progress = 1
        task.speed = 0
      } else if (task.kind === 'file') {
        await runFileJob({
          task,
          partPath: part,
          signal: r.ac.signal,
          onProgress,
          limiter: new RateLimiter(() => this.speedLimit()),
          onThrottle: (i) => this.onThrottle(task, i),
          onConnections: (n) => dl.write(`sayt cheklovi: parallel ulanishlar ${n} ga kamaytirildi`),
          refreshContext: this.deps.refreshContext
        })
        task.progress = 1
        task.speed = 0
        // webm mp4 ga '-c copy' bilan o'tmaydi (VP8/VP9): ffmpeg'siz ham o'z kengaytmasida saqlanadi
        if (useJs || (await sniffContainer(part)) === 'webm') await this.finalizeJs(task, part, r.ac.signal, !useJs)
        else {
          // vositalar yuklanmasa/ishlamasa (birinchi ishga tushish, oflayn, siyosat) fayl ffmpeg'siz saqlanadi;
          // faqat foydalanuvchi ffmpeg'ni majburlagan bo'lsa xato qaytadi
          let fileBins: Bins | null = null
          try {
            fileBins = await getBins()
          } catch (e) {
            if (isAbort(mapError(e)) || mode === 'ffmpeg') throw e
            dl.write(`vositalar tayyor emas, ffmpeg'siz saqlanadi: ${e instanceof Error ? e.message : String(e)}`)
          }
          if (fileBins) await (this.deps.finalize ?? finalizeMedia)({ bins: fileBins, partPath: part, finalPath: task.outputPath, signal: r.ac.signal })
          else await this.finalizeJs(task, part, r.ac.signal)
        }
      } else if (useJs) {
        await this.streamJs(task, bins as Bins, onProgress, r.ac.signal)
      } else {
        await (this.deps.stream ?? runStreamJob)({ task, bins: bins as Bins, outPath: part, signal: r.ac.signal, onProgress, log: dl.write })
        task.progress = 1
        task.speed = 0
        await (this.deps.finalize ?? finalizeMedia)({ bins: bins as Bins, partPath: part, finalPath: task.outputPath, signal: r.ac.signal })
      }
      task.status = 'done'
      task.progress = 1
      dl.write('tugadi: muvaffaqiyatli')
    } catch (raw) {
      const e = mapError(raw)
      if (r.reason === 'pause' || (isAbort(e) && r.reason !== 'cancel')) {
        task.status = 'paused'
        task.speed = 0
      } else if (r.reason === 'cancel' || isAbort(e)) {
        task.status = 'cancelled'
        task.errorCode = ErrorCode.CANCELLED
        await removePartial(part)
      } else {
        task.status = 'failed'
        task.speed = 0
        dl.write(`XATO: ${(e as OqimError).code ?? '-'}: ${e instanceof Error ? e.message : String(e)}`)
        if (task.kind === 'file' && (e as OqimError).code === ErrorCode.FFMPEG_FAIL) await removePartial(part)
        if (e instanceof OqimError) {
          task.errorCode = e.code
          task.errorDetail = e.message
        } else {
          task.errorDetail = e instanceof Error ? e.message : String(e)
        }
      }
    } finally {
      this.running.delete(task.id)
      task.waitUntil = null
      this.changed(task, true)
      this.pump()
    }
  }

  /** Ushlanmagan sahifa: to'liq manzil yt-dlp'ga beriladi (cookie fayli har ishga tushirishda alohida, tugagach o'chadi). */
  private async runPage(task: DownloadTask, bins: Bins, canMerge: boolean, onProgress: (p: ProgressInfo) => void, signal: AbortSignal): Promise<void> {
    const env = this.deps.pageEnv?.(bins)
    if (!env) throw new OqimError(ErrorCode.YTDLP_FAIL, 'yt-dlp muhiti sozlanmagan')
    const res = await (this.deps.page ?? runPageJob)({
      ...env,
      req: { url: task.url, headers: task.headers },
      jobId: task.id,
      selector: task.quality?.formatId || formatSelector(null, canMerge),
      playlist: !!task.quality?.playlist,
      canMerge,
      ffmpegDir: canMerge ? dirname(bins.ffmpeg) : undefined,
      outBase: task.outputPath.replace(/\.mp4$/i, ''),
      signal,
      onProgress,
      limitRateKBps: this.deps.getSettings().speedLimitKBps ?? null,
      // pauzada .part saqlanadi (yt-dlp o'zi davom ettiradi); bekor qilinganda o'chiriladi
      cleanupOnAbort: () => this.running.get(task.id)?.reason !== 'pause'
    })
    task.outputPath = res.file
  }

  private warn(task: DownloadTask, code: ErrorCode): void {
    if (!task.warnings.includes(code)) task.warnings.push(code)
  }

  /** ffmpeg'siz yakunlash (fayl yuklash): konteynerni aniqlab, tekshirib, tegishli kengaytma bilan saqlaydi. */
  private async finalizeJs(task: DownloadTask, part: string, signal: AbortSignal, quiet = false): Promise<void> {
    if (!quiet) this.warn(task, ErrorCode.REMUX_JS_FALLBACK)
    const kind = await sniffContainer(part)
    const base = task.outputPath.replace(/\.mp4$/i, '')
    let final = task.outputPath
    if (kind === 'ts') {
      const res = await remuxHlsTs({ inputTs: part, outMp4: task.outputPath, signal })
      final = res.outPath
      if (res.warning) this.warn(task, ErrorCode.UNSUPPORTED_CODEC)
    } else if (kind === 'webm') {
      final = `${base}.webm`
      await rename(part, final)
    } else if (kind === 'mp4') {
      await rename(part, final)
    } else {
      await rm(part, { force: true })
      throw new OqimError(ErrorCode.BAD_OUTPUT, 'noma‘lum konteyner')
    }
    task.outputPath = final
    try {
      await assertValidOutput(final)
    } catch (e) {
      await rm(final, { force: true })
      throw e
    }
  }

  /** HLS/DASH: yt-dlp native yuklagich → JS remux (H.264+AAC bo'lsa mp4, aks holda .ts). */
  private async streamJs(task: DownloadTask, bins: Bins, onProgress: (p: ProgressInfo) => void, signal: AbortSignal): Promise<void> {
    this.warn(task, ErrorCode.REMUX_JS_FALLBACK)
    const outBase = task.outputPath.replace(/\.mp4$/i, '') + '.raw'
    const got = await (this.deps.ytdlp ?? runYtdlpNative)({
      task,
      bins,
      outBase,
      signal,
      onProgress,
      limitRateKBps: this.deps.getSettings().speedLimitKBps ?? null,
      // pauzada `.part` saqlanadi (davom ettiriladi); bekor qilinganda o'chiriladi
      cleanupOnAbort: () => this.running.get(task.id)?.reason !== 'pause'
    })
    if (got.resumedFromScratch) this.warn(task, ErrorCode.RESUMED_FROM_SCRATCH)
    task.progress = 1
    task.speed = 0
    let final = task.outputPath
    if (task.kind === 'hls' || got.ext === 'ts') {
      const res = await remuxHlsTs({ inputTs: got.file, outMp4: task.outputPath, signal })
      final = res.outPath
      if (res.warning) this.warn(task, ErrorCode.UNSUPPORTED_CODEC)
    } else {
      // DASH: yt-dlp bitta birlashgan fMP4 fayl qoldiradi (init + segmentlar)
      await rename(got.file, final)
    }
    task.outputPath = final
    try {
      await assertValidOutput(final)
    } catch (e) {
      await rm(final, { force: true })
      throw e
    }
  }

  private changed(t: DownloadTask, force = false): void {
    const now = Date.now()
    t.updatedAt = now
    if (force || now - (this.lastEmit.get(t.id) ?? 0) >= 200) {
      this.lastEmit.set(t.id, now)
      const ev: DownloadProgressEvent = {
        id: t.id,
        status: t.status,
        progress: t.progress,
        bytesDone: t.bytesDone,
        totalBytes: t.totalBytes,
        speed: t.speed,
        errorCode: t.errorCode,
        outputPath: t.outputPath,
        warnings: t.warnings,
        waitUntil: t.waitUntil ?? null
      }
      this.emit('progress', ev)
    }
    if (force) this.save()
  }

  private save(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveNow()
    }, 500)
  }

  saveNow(): void {
    try {
      mkdirSync(dirname(this.deps.file), { recursive: true })
      const tmp = `${this.deps.file}.tmp`
      writeFileSync(tmp, JSON.stringify(this.list(), null, 2), 'utf8')
      renameSync(tmp, this.deps.file)
    } catch {
      /* keyingi urinishda yoziladi */
    }
  }
}

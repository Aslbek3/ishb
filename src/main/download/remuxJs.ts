// ffmpeg'siz (toza JS) remux: HLS .ts -> fMP4 (mux.js) va DASH fMP4 segmentlarini birlashtirish.
// 'electron' import qilinmaydi: oddiy node ostida ham ishlaydi (testlar uchun).
import { copyFile, open, rename, stat, unlink } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { parse, format } from 'node:path'
import muxjs from 'mux.js'
import { ErrorCode, OqimError } from '../../shared/errors'
import { scanTopLevel } from './validate'

const TS_PACKET = 188
const READ_CHUNK = 1024 * 1024
const DETECT_BYTES = 512 * 1024
const DEFAULT_FLUSH_BYTES = 16 * 1024 * 1024

export interface TsCodecs {
  video: 'h264' | 'other' | null
  audio: 'aac' | 'other' | null
  pids: {
    pmt: number | null
    video: number | null
    audio: number | null
    videoType: number | null
    audioType: number | null
  }
}

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError')
}

// ---------- PAT/PMT ----------

const VIDEO_TYPES = new Set([0x01, 0x02, 0x10, 0x1b, 0x1e, 0x20, 0x24, 0x27, 0x42, 0xd1, 0xea])
const AUDIO_OTHER_TYPES = new Set([0x03, 0x04, 0x11, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x8a, 0x91, 0x94, 0xc1, 0xc2])
// stream_type 0x06 (private PES) ichida audio bo'lishi mumkin: AC-3 / E-AC-3 / DTS / AAC deskriptorlari
const AUDIO_DESCRIPTORS = new Set([0x6a, 0x7a, 0x7b, 0x7c, 0x81])

function findAlignedSync(buf: Buffer): number {
  const max = Math.min(buf.length - TS_PACKET * 3, TS_PACKET * 8)
  for (let i = 0; i < max; i++) {
    if (buf[i] === 0x47 && buf[i + TS_PACKET] === 0x47 && buf[i + 2 * TS_PACKET] === 0x47) return i
  }
  // juda kichik bufer
  for (let i = 0; i < Math.min(buf.length, TS_PACKET); i++) if (buf[i] === 0x47) return i
  return -1
}

/** PSI bo'limlarini PID bo'yicha yig'adi (pointer_field va bir necha paketga bo'lingan bo'limlarni hisobga oladi). */
class SectionCollector {
  private acc = new Map<number, Buffer>()
  /** To'liq bo'lim tayyor bo'lsa qaytaradi. */
  push(pid: number, pusi: boolean, payload: Buffer): Buffer | null {
    let cur = this.acc.get(pid)
    let done: Buffer | null = null
    if (pusi) {
      const pointer = payload[0] ?? 0
      if (cur && pointer > 0) {
        cur = Buffer.concat([cur, payload.subarray(1, 1 + pointer)])
        done = this.complete(cur)
      }
      cur = payload.subarray(1 + pointer)
      this.acc.set(pid, cur)
    } else if (cur) {
      cur = Buffer.concat([cur, payload])
      this.acc.set(pid, cur)
    }
    if (done) return done
    if (cur) {
      const c = this.complete(cur)
      if (c) {
        this.acc.delete(pid)
        return c
      }
    }
    return null
  }
  private complete(b: Buffer): Buffer | null {
    if (b.length < 3) return null
    const len = ((b[1] & 0x0f) << 8) | b[2]
    return b.length >= 3 + len ? b.subarray(0, 3 + len) : null
  }
}

export function detectTsCodecs(buf: Buffer): TsCodecs {
  const res: TsCodecs = {
    video: null,
    audio: null,
    pids: { pmt: null, video: null, audio: null, videoType: null, audioType: null }
  }
  const start = findAlignedSync(buf)
  if (start < 0) return res
  const sections = new SectionCollector()
  let pmtPid: number | null = null
  for (let p = start; p + TS_PACKET <= buf.length; p += TS_PACKET) {
    if (buf[p] !== 0x47) continue
    const pid = ((buf[p + 1] & 0x1f) << 8) | buf[p + 2]
    const pusi = (buf[p + 1] & 0x40) !== 0
    const afc = (buf[p + 3] >> 4) & 3
    if (!(afc & 1)) continue
    let off = p + 4
    if (afc & 2) off += 1 + buf[p + 4]
    if (off >= p + TS_PACKET) continue
    const payload = buf.subarray(off, p + TS_PACKET)
    if (pid === 0 && pmtPid === null) {
      const s = sections.push(pid, pusi, payload)
      if (s && s[0] === 0x00) {
        // PAT: 8 baytlik sarlavha, har bir yozuv 4 bayt, oxirida CRC
        for (let i = 8; i + 4 <= s.length - 4; i += 4) {
          const prog = s.readUInt16BE(i)
          const ppid = ((s[i + 2] & 0x1f) << 8) | s[i + 3]
          if (prog !== 0) {
            pmtPid = ppid
            break
          }
        }
      }
    } else if (pmtPid !== null && pid === pmtPid) {
      const s = sections.push(pid, pusi, payload)
      if (s && s[0] === 0x02 && s.length >= 16) {
        res.pids.pmt = pmtPid
        const progInfoLen = ((s[10] & 0x0f) << 8) | s[11]
        let i = 12 + progInfoLen
        const end = s.length - 4
        while (i + 5 <= end) {
          const type = s[i]
          const espid = ((s[i + 1] & 0x1f) << 8) | s[i + 2]
          const esLen = ((s[i + 3] & 0x0f) << 8) | s[i + 4]
          const desc = s.subarray(i + 5, Math.min(i + 5 + esLen, end))
          i += 5 + esLen
          if (VIDEO_TYPES.has(type)) {
            if (res.pids.video === null) {
              res.pids.video = espid
              res.pids.videoType = type
              res.video = type === 0x1b ? 'h264' : 'other'
            }
          } else {
            let audioKind: 'aac' | 'other' | null = null
            if (type === 0x0f) audioKind = 'aac'
            else if (AUDIO_OTHER_TYPES.has(type)) audioKind = 'other'
            else if (type === 0x06) {
              for (let d = 0; d + 2 <= desc.length; d += 2 + desc[d + 1]) {
                if (AUDIO_DESCRIPTORS.has(desc[d])) {
                  audioKind = 'other'
                  break
                }
              }
            }
            if (audioKind && res.pids.audio === null) {
              res.pids.audio = espid
              res.pids.audioType = type
              res.audio = audioKind
            }
          }
        }
        return res
      }
    }
  }
  return res
}

/**
 * Video PES boshlanadigan paket kalit kadr (IDR) bilan boshlanyaptimi: adaptation field'dagi
 * random_access_indicator yoki birinchi paket ichida SPS(7)/IDR(5) NAL borligi.
 * Flush faqat GOP chegarasida bo'lishi kerak: mux.js aks holda oldingi GOP kadrlarini takrorlaydi.
 */
function isKeyframeStart(d: Buffer, p: number): boolean {
  const afc = (d[p + 3] >> 4) & 3
  let off = p + 4
  if (afc & 2) {
    if (d[p + 4] > 0 && (d[p + 5] & 0x40) !== 0) return true
    off += 1 + d[p + 4]
  }
  for (let i = off; i + 4 < p + TS_PACKET; i++) {
    if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1) {
      const t = d[i + 3] & 0x1f
      if (t === 5 || t === 7) return true
    }
  }
  return false
}

// ---------- HLS .ts -> fMP4 ----------

export interface RemuxHlsOptions {
  inputTs: string
  outMp4: string
  signal?: AbortSignal
  onProgress?: (p: number | null) => void
  /** Testlar uchun: shuncha bayt to'planganda (video PES chegarasida) oqimni flush qiladi. */
  flushBytes?: number
}

function tsSibling(outMp4: string): string {
  const p = parse(outMp4)
  return format({ dir: p.dir, name: p.name, ext: '.ts' })
}

async function moveFile(from: string, to: string): Promise<void> {
  if (from === to) return
  try {
    await rename(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await copyFile(from, to)
    await unlink(from)
  }
}

export async function remuxHlsTs(
  opts: RemuxHlsOptions
): Promise<{ container: 'mp4' | 'ts'; outPath: string; warning?: 'UNSUPPORTED_CODEC' }> {
  const { inputTs, outMp4, signal, onProgress } = opts
  if (signal?.aborted) throw abortError()
  const total = (await stat(inputTs)).size
  if (total === 0) throw new OqimError(ErrorCode.BAD_OUTPUT, 'kirish fayli bo\'sh')

  const input = await open(inputTs, 'r')
  let out: Awaited<ReturnType<typeof open>> | null = null
  let outCreated = false
  try {
    const head = Buffer.alloc(Math.min(total, DETECT_BYTES))
    const { bytesRead } = await input.read(head, 0, head.length, 0)
    const codecs = detectTsCodecs(head.subarray(0, bytesRead))
    const canMux = (codecs.video === 'h264' && codecs.audio !== 'other') || (codecs.video === null && codecs.audio === 'aac')

    if (!canMux) {
      await input.close()
      const tsPath = tsSibling(outMp4)
      await moveFile(inputTs, tsPath)
      onProgress?.(1)
      return { container: 'ts', outPath: tsPath, warning: 'UNSUPPORTED_CODEC' }
    }

    const flushBytes = opts.flushBytes ?? DEFAULT_FLUSH_BYTES
    const flushPid = codecs.pids.video ?? codecs.pids.audio
    const audioOnly = codecs.pids.video === null
    const transmuxer = new muxjs.mp4.Transmuxer({ keepOriginalTimestamps: false })
    let pending: Uint8Array[] = []
    let initWritten = false
    transmuxer.on('data', (seg: { initSegment: Uint8Array; data: Uint8Array }) => {
      if (!initWritten) {
        pending.push(seg.initSegment)
        initWritten = true
      }
      pending.push(seg.data)
    })

    out = await open(outMp4, 'w')
    outCreated = true
    let written = 0
    const drain = async (): Promise<void> => {
      const list = pending
      pending = []
      for (const part of list) {
        let o = 0
        while (o < part.length) {
          const { bytesWritten } = await out!.write(part, o, part.length - o)
          o += bytesWritten
        }
        written += part.length
      }
    }

    let sync = findAlignedSync(head.subarray(0, bytesRead))
    if (sync < 0) sync = 0
    let pos = sync
    let carry: Buffer = Buffer.alloc(0)
    let sinceFlush = 0
    while (pos < total) {
      if (signal?.aborted) throw abortError()
      const chunk = Buffer.alloc(Math.min(READ_CHUNK, total - pos))
      const r = await input.read(chunk, 0, chunk.length, pos)
      if (r.bytesRead === 0) break
      pos += r.bytesRead
      const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, r.bytesRead)]) : chunk.subarray(0, r.bytesRead)
      const usable = Math.floor(data.length / TS_PACKET) * TS_PACKET
      carry = Buffer.from(data.subarray(usable))
      let segStart = 0
      for (let p = 0; p < usable; p += TS_PACKET) {
        if (sinceFlush + (p - segStart) < flushBytes || flushPid === null) continue
        if (data[p] !== 0x47) continue
        const pid = ((data[p + 1] & 0x1f) << 8) | data[p + 2]
        if (pid === flushPid && (data[p + 1] & 0x40) !== 0 && p > segStart && (audioOnly || isKeyframeStart(data, p))) {
          transmuxer.push(data.subarray(segStart, p))
          transmuxer.flush()
          await drain()
          sinceFlush = 0
          segStart = p
        }
      }
      if (usable > segStart) {
        transmuxer.push(data.subarray(segStart, usable))
        sinceFlush += usable - segStart
      }
      onProgress?.(Math.min(1, pos / total))
    }
    if (signal?.aborted) throw abortError()
    transmuxer.flush()
    await drain()
    await out.close()
    out = null
    if (written === 0) throw new OqimError(ErrorCode.BAD_OUTPUT, 'mux.js hech narsa chiqarmadi')
    onProgress?.(1)
    await input.close()
    await unlink(inputTs).catch(() => undefined)
    return { container: 'mp4', outPath: outMp4 }
  } catch (e) {
    await out?.close().catch(() => undefined)
    await input.close().catch(() => undefined)
    if (outCreated) await unlink(outMp4).catch(() => undefined)
    throw e
  }
}

// ---------- DASH fMP4 ----------

export async function concatDash(opts: {
  files: string[]
  outMp4: string
  signal?: AbortSignal
}): Promise<{ outPath: string }> {
  const { files, outMp4, signal } = opts
  if (signal?.aborted) throw abortError()
  if (files.length === 0) throw new OqimError(ErrorCode.DASH_NO_INIT, 'segmentlar yo\'q')
  const scan = await scanTopLevel(files[0]).catch(() => null)
  const first = scan?.boxes[0]?.type
  if (!scan || (first !== 'ftyp' && first !== 'moov') || !scan.boxes.some((b) => b.type === 'moov')) {
    throw new OqimError(ErrorCode.DASH_NO_INIT, 'birinchi fayl init segment (ftyp/moov) emas')
  }
  if (files.length === 1) {
    await moveFile(files[0], outMp4)
    return { outPath: outMp4 }
  }
  const out = await open(outMp4, 'w')
  try {
    for (const f of files) {
      if (signal?.aborted) throw abortError()
      const rs = createReadStream(f)
      try {
        for await (const chunk of rs) {
          if (signal?.aborted) throw abortError()
          const b = chunk as Buffer
          let o = 0
          while (o < b.length) {
            const { bytesWritten } = await out.write(b, o, b.length - o)
            o += bytesWritten
          }
        }
      } finally {
        rs.destroy()
      }
    }
    await out.close()
  } catch (e) {
    await out.close().catch(() => undefined)
    await unlink(outMp4).catch(() => undefined)
    throw e
  }
  return { outPath: outMp4 }
}

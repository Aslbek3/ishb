// Chiqish faylini tashqi jarayonlarsiz (ffprobe'siz) tekshirish: mp4 / ts / webm.
// Katta fayllarni to'liq o'qimaydi: faqat box sarlavhalari va kichik moov/moof qismlari.
import { open, stat } from 'node:fs/promises'
import { ErrorCode, OqimError } from '../../shared/errors'

export type ContainerKind = 'mp4' | 'ts' | 'webm' | 'unknown'

export interface BoxInfo {
  type: string
  /** Fayldagi boshlanish offseti */
  offset: number
  /** Box to'liq hajmi (sarlavha bilan) */
  size: number
  headerSize: number
}

const MAX_META_BOX = 256 * 1024 * 1024 // moov/moof uchun xotira chegarasi
const TS_PACKET = 188

// ---------- box yordamchilari ----------

/** Fayl ichida [start, end) oraliqdagi yuqori daraja box sarlavhalarini o'qiydi. */
export async function scanTopLevel(path: string): Promise<{ boxes: BoxInfo[]; fileSize: number; truncated: boolean }> {
  const fh = await open(path, 'r')
  try {
    const fileSize = (await fh.stat()).size
    const boxes: BoxInfo[] = []
    const head = Buffer.alloc(16)
    let pos = 0
    let truncated = false
    while (pos + 8 <= fileSize) {
      const { bytesRead } = await fh.read(head, 0, 16, pos)
      if (bytesRead < 8) break
      let size = head.readUInt32BE(0)
      const type = head.toString('latin1', 4, 8)
      let headerSize = 8
      if (!/^[\x20-\x7e]{4}$/.test(type)) {
        truncated = true // buzilgan sarlavha
        break
      }
      if (size === 1) {
        if (bytesRead < 16) {
          truncated = true
          break
        }
        size = Number(head.readBigUInt64BE(8))
        headerSize = 16
      } else if (size === 0) {
        size = fileSize - pos
      }
      if (size < headerSize) {
        truncated = true
        break
      }
      if (pos + size > fileSize) {
        boxes.push({ type, offset: pos, size: fileSize - pos, headerSize })
        truncated = true
        break
      }
      boxes.push({ type, offset: pos, size, headerSize })
      pos += size
    }
    if (!truncated && pos !== fileSize) truncated = true // dum qoldiq
    return { boxes, fileSize, truncated }
  } finally {
    await fh.close()
  }
}

interface ChildBox {
  type: string
  /** payload boshlanishi (sarlavhadan keyin) */
  start: number
  end: number
}

function children(buf: Buffer, start: number, end: number): ChildBox[] {
  const out: ChildBox[] = []
  let pos = start
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    let hdr = 8
    if (size === 1) {
      if (pos + 16 > end) break
      size = Number(buf.readBigUInt64BE(pos + 8))
      hdr = 16
    } else if (size === 0) {
      size = end - pos
    }
    if (size < hdr || pos + size > end) break
    out.push({ type, start: pos + hdr, end: pos + size })
    pos += size
  }
  return out
}

const find = (list: ChildBox[], type: string): ChildBox | undefined => list.find((c) => c.type === type)

interface TrackInfo {
  id: number
  timescale: number
  stszCount: number
  trexDuration: number
}

interface MoovInfo {
  timescale: number
  duration: number | null
  mehd: number | null
  fragmented: boolean
  tracks: TrackInfo[]
  stszTotal: number
}

function parseMoov(buf: Buffer): MoovInfo {
  const info: MoovInfo = { timescale: 0, duration: null, mehd: null, fragmented: false, tracks: [], stszTotal: 0 }
  const top = children(buf, 0, buf.length)
  const moov = find(top, 'moov')
  if (!moov) return info
  const kids = children(buf, moov.start, moov.end)
  const mvhd = find(kids, 'mvhd')
  if (mvhd && mvhd.end - mvhd.start >= 20) {
    const v = buf[mvhd.start]
    if (v === 1 && mvhd.end - mvhd.start >= 32) {
      info.timescale = buf.readUInt32BE(mvhd.start + 20)
      const d = Number(buf.readBigUInt64BE(mvhd.start + 24))
      info.duration = d > 0 && d < 2 ** 53 && d !== 0xffffffffffffffff ? d : null
    } else if (v === 0) {
      info.timescale = buf.readUInt32BE(mvhd.start + 12)
      const d = buf.readUInt32BE(mvhd.start + 16)
      info.duration = d > 0 && d !== 0xffffffff ? d : null
    }
  }
  const mvex = find(kids, 'mvex')
  const trex = new Map<number, number>()
  if (mvex) {
    info.fragmented = true
    for (const c of children(buf, mvex.start, mvex.end)) {
      if (c.type === 'mehd' && c.end - c.start >= 8) {
        const v = buf[c.start]
        const d = v === 1 && c.end - c.start >= 12 ? Number(buf.readBigUInt64BE(c.start + 4)) : buf.readUInt32BE(c.start + 4)
        info.mehd = d > 0 ? d : null
      } else if (c.type === 'trex' && c.end - c.start >= 24) {
        trex.set(buf.readUInt32BE(c.start + 4), buf.readUInt32BE(c.start + 12))
      }
    }
  }
  for (const trak of kids.filter((k) => k.type === 'trak')) {
    const tk = children(buf, trak.start, trak.end)
    const track: TrackInfo = { id: 0, timescale: info.timescale, stszCount: 0, trexDuration: 0 }
    const tkhd = find(tk, 'tkhd')
    if (tkhd) track.id = buf.readUInt32BE(tkhd.start + (buf[tkhd.start] === 1 ? 20 : 12))
    const mdia = find(tk, 'mdia')
    if (mdia) {
      const md = children(buf, mdia.start, mdia.end)
      const mdhd = find(md, 'mdhd')
      if (mdhd) track.timescale = buf.readUInt32BE(mdhd.start + (buf[mdhd.start] === 1 ? 20 : 12))
      const minf = find(md, 'minf')
      const stbl = minf && find(children(buf, minf.start, minf.end), 'stbl')
      const stsz = stbl && find(children(buf, stbl.start, stbl.end), 'stsz')
      if (stsz && stsz.end - stsz.start >= 12) track.stszCount = buf.readUInt32BE(stsz.start + 8)
    }
    track.trexDuration = trex.get(track.id) ?? 0
    info.stszTotal += track.stszCount
    info.tracks.push(track)
  }
  return info
}

interface MoofInfo {
  samples: number
  /** track id -> trun davomiyliklari yig'indisi (track timescale birligida) */
  durations: Map<number, number>
}

function parseMoof(buf: Buffer, trexDefaults: Map<number, number>, out: MoofInfo): void {
  const moof = find(children(buf, 0, buf.length), 'moof')
  if (!moof) return
  for (const traf of children(buf, moof.start, moof.end).filter((c) => c.type === 'traf')) {
    const tk = children(buf, traf.start, traf.end)
    const tfhd = find(tk, 'tfhd')
    if (!tfhd || tfhd.end - tfhd.start < 8) continue
    const flags = buf.readUIntBE(tfhd.start + 1, 3)
    const trackId = buf.readUInt32BE(tfhd.start + 4)
    let p = tfhd.start + 8
    if (flags & 0x1) p += 8
    if (flags & 0x2) p += 4
    let defDur = trexDefaults.get(trackId) ?? 0
    if (flags & 0x8) defDur = buf.readUInt32BE(p)
    for (const trun of tk.filter((c) => c.type === 'trun')) {
      if (trun.end - trun.start < 8) continue
      const tf = buf.readUIntBE(trun.start + 1, 3)
      const count = buf.readUInt32BE(trun.start + 4)
      out.samples += count
      let q = trun.start + 8
      if (tf & 0x1) q += 4
      if (tf & 0x4) q += 4
      let dur = 0
      if (tf & 0x100) {
        let stride = 4
        if (tf & 0x200) stride += 4
        if (tf & 0x400) stride += 4
        if (tf & 0x800) stride += 4
        for (let i = 0; i < count && q + stride * (i + 1) <= trun.end; i++) dur += buf.readUInt32BE(q + stride * i)
      } else {
        dur = defDur * count
      }
      out.durations.set(trackId, (out.durations.get(trackId) ?? 0) + dur)
    }
  }
}

async function readBox(path: string, box: BoxInfo): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(box.size)
    const { bytesRead } = await fh.read(buf, 0, box.size, box.offset)
    return bytesRead === box.size ? buf : buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

// ---------- mp4 ----------

export async function validateMp4(path: string): Promise<{ ok: boolean; duration: number | null; reason?: string }> {
  const fail = (reason: string) => ({ ok: false, duration: null, reason })
  let scan
  try {
    scan = await scanTopLevel(path)
  } catch (e) {
    return fail(`o'qib bo'lmadi: ${(e as Error).message}`)
  }
  const { boxes, fileSize, truncated } = scan
  if (fileSize === 0) return fail('fayl bo\'sh')
  if (!boxes.some((b) => b.type === 'ftyp')) return fail('ftyp box yo\'q')
  const moovBox = boxes.find((b) => b.type === 'moov')
  if (!moovBox) return fail('moov box yo\'q (fayl to\'liq emas)')
  if (truncated) return fail('fayl uzilgan (oxirgi box to\'liq emas)')
  if (moovBox.size > MAX_META_BOX) return fail('moov juda katta')

  const moov = parseMoov(await readBox(path, moovBox))
  const trexDefaults = new Map(moov.tracks.map((t) => [t.id, t.trexDuration]))
  const agg: MoofInfo = { samples: 0, durations: new Map() }
  for (const b of boxes) {
    if (b.type !== 'moof') continue
    if (b.size > MAX_META_BOX) return fail('moof juda katta')
    parseMoof(await readBox(path, b), trexDefaults, agg)
  }
  const total = moov.stszTotal + agg.samples
  if (total <= 0) return fail('namunalar (samples) yo\'q')
  if (moov.fragmented && agg.samples === 0 && moov.stszTotal === 0) return fail('fragmentlar yo\'q')

  let duration: number | null = null
  if (moov.duration !== null && moov.timescale > 0) {
    duration = moov.duration / moov.timescale
  } else if (moov.mehd !== null && moov.timescale > 0) {
    duration = moov.mehd / moov.timescale
  } else if (agg.durations.size > 0) {
    const first = moov.tracks[0]
    const ticks = first ? (agg.durations.get(first.id) ?? 0) : 0
    const ts = first?.timescale || moov.timescale
    if (ticks > 0 && ts > 0) duration = ticks / ts
  }
  return { ok: true, duration }
}

// ---------- ts ----------

/** Birinchi ishonchli sync offsetini topadi (kamida 5 ta ketma-ket 0x47). */
function findSync(buf: Buffer): number {
  const lim = buf.length - TS_PACKET * 4
  for (let i = 0; i < Math.min(lim, TS_PACKET * 8 + 1); i++) {
    if (buf[i] !== 0x47) continue
    let ok = true
    for (let k = 1; k < 5; k++) if (buf[i + k * TS_PACKET] !== 0x47) { ok = false; break }
    if (ok) return i
  }
  return -1
}

export async function validateTs(path: string): Promise<{ ok: boolean; syncCount: number; reason?: string }> {
  let fh
  try {
    fh = await open(path, 'r')
  } catch (e) {
    return { ok: false, syncCount: 0, reason: `o'qib bo'lmadi: ${(e as Error).message}` }
  }
  try {
    const size = (await fh.stat()).size
    if (size < TS_PACKET * 20) return { ok: false, syncCount: 0, reason: 'fayl juda kichik' }
    const probe = Buffer.alloc(Math.min(size, TS_PACKET * 16))
    await fh.read(probe, 0, probe.length, 0)
    const first = findSync(probe)
    if (first < 0) return { ok: false, syncCount: 0, reason: 'TS sinxronizatsiya baytlari topilmadi' }
    const chunkPackets = 5600 // ~1 MiB
    const buf = Buffer.alloc(chunkPackets * TS_PACKET)
    let syncCount = 0
    let run = 0
    let maxRun = 0
    let pos = first
    while (pos + TS_PACKET <= size) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos)
      const n = Math.floor(bytesRead / TS_PACKET)
      if (n === 0) break
      for (let i = 0; i < n; i++) {
        if (buf[i * TS_PACKET] === 0x47) {
          syncCount++
          run++
          if (run > maxRun) maxRun = run
        } else run = 0
      }
      pos += n * TS_PACKET
    }
    if (syncCount < 20) return { ok: false, syncCount, reason: `TS paketlar kam (${syncCount})` }
    if (maxRun < 20) return { ok: false, syncCount, reason: 'ketma-ket 20 ta TS paket yo\'q' }
    return { ok: true, syncCount }
  } finally {
    await fh.close()
  }
}

// ---------- sniff / umumiy ----------

export async function sniffContainer(path: string): Promise<ContainerKind> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(TS_PACKET * 16)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const b = buf.subarray(0, bytesRead)
    if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'
    if (b.length >= 8) {
      const t = b.toString('latin1', 4, 8)
      if (t === 'ftyp' || t === 'moov' || t === 'moof' || t === 'styp') return 'mp4'
    }
    if (findSync(b) >= 0) return 'ts'
    return 'unknown'
  } finally {
    await fh.close()
  }
}

export async function validateOutput(
  path: string
): Promise<{ ok: boolean; kind: ContainerKind; duration: number | null; reason?: string }> {
  let size: number
  try {
    size = (await stat(path)).size
  } catch (e) {
    return { ok: false, kind: 'unknown', duration: null, reason: `fayl yo'q: ${(e as Error).message}` }
  }
  if (size === 0) return { ok: false, kind: 'unknown', duration: null, reason: 'fayl bo\'sh' }
  const kind = await sniffContainer(path)
  if (kind === 'mp4') {
    const r = await validateMp4(path)
    return { ok: r.ok, kind, duration: r.duration, reason: r.reason }
  }
  if (kind === 'ts') {
    const r = await validateTs(path)
    return { ok: r.ok, kind, duration: null, reason: r.reason }
  }
  if (kind === 'webm') return { ok: true, kind, duration: null }
  return { ok: false, kind, duration: null, reason: 'noma\'lum konteyner' }
}

export async function assertValidOutput(
  path: string
): Promise<{ ok: boolean; kind: ContainerKind; duration: number | null; reason?: string }> {
  const r = await validateOutput(path)
  if (!r.ok) throw new OqimError(ErrorCode.BAD_OUTPUT, r.reason ?? 'chiqish fayli yaroqsiz')
  return r
}

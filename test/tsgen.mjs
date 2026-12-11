// Sintetik, lekin tuzilishi to'g'ri MPEG-TS generatori (enkoder yo'q!).
// Video: Annex-B (AUD+SPS+PPS+IDR / non-IDR), SPS/PPS 320x240 baseline; audio: ADTS AAC-LC 44.1kHz stereo.
// Slice ma'lumotlari tasodifiy bayt (haqiqiy dekodlanmaydi) - faqat konteyner/transmux testlari uchun.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const PMT_PID = 0x1000
const VIDEO_PID = 0x100
const AUDIO_PID = 0x101
const BASE_PTS = 126000 // 1.4 s (nolga teng emas: mux.js timeline testi uchun)

// 320x240 baseline SPS: bitlarni o'zimiz yozamiz (ue(v) kodlash)
function buildSps(widthMbs, heightMbs) {
  const bits = []
  const u = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1) }
  const ue = (v) => {
    const x = v + 1
    const len = 32 - Math.clz32(x)
    u(0, len - 1)
    u(x, len)
  }
  u(66, 8) // profile_idc baseline
  u(0xc0, 8) // constraint flags
  u(30, 8) // level 3.0
  ue(0) // sps id
  ue(0) // log2_max_frame_num_minus4
  ue(2) // pic_order_cnt_type
  ue(1) // max_num_ref_frames
  u(0, 1) // gaps
  ue(widthMbs - 1)
  ue(heightMbs - 1)
  u(1, 1) // frame_mbs_only
  u(1, 1) // direct_8x8_inference
  u(0, 1) // cropping
  u(0, 1) // vui
  u(1, 1) // rbsp stop bit
  while (bits.length % 8) bits.push(0)
  const out = [0x67]
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  return Buffer.from(out)
}
const SPS = buildSps(20, 15)
const PPS = Buffer.from('68ce3c80', 'hex')

function crc32mpeg(buf) {
  let crc = 0xffffffff
  for (const b of buf) {
    crc ^= b << 24
    for (let i = 0; i < 8; i++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1
  }
  return crc >>> 0
}

function withCrc(section) {
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32mpeg(section))
  return Buffer.concat([section, crc])
}

function pat() {
  const body = Buffer.from([
    0x00, // table_id
    0xb0, 0x0d, // section_syntax=1, length=13
    0x00, 0x01, // transport_stream_id
    0xc1, 0x00, 0x00, // version, section numbers
    0x00, 0x01, // program 1
    0xe0 | (PMT_PID >> 8), PMT_PID & 0xff
  ])
  return withCrc(body)
}

function pmt({ withAudio, videoType, audioType }) {
  const streams = [Buffer.from([videoType, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0x00])]
  if (withAudio) streams.push(Buffer.from([audioType, 0xe0 | (AUDIO_PID >> 8), AUDIO_PID & 0xff, 0xf0, 0x00]))
  const es = Buffer.concat(streams)
  const sectionLen = 9 + es.length + 4
  const head = Buffer.from([
    0x02,
    0xb0 | (sectionLen >> 8), sectionLen & 0xff,
    0x00, 0x01, // program_number
    0xc1, 0x00, 0x00,
    0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, // PCR_PID
    0xf0, 0x00 // program_info_length
  ])
  return withCrc(Buffer.concat([head, es]))
}

class Packetizer {
  constructor() {
    this.cc = new Map()
    this.packets = []
  }
  nextCc(pid) {
    const v = this.cc.get(pid) ?? 0
    this.cc.set(pid, (v + 1) & 0x0f)
    return v
  }
  /** payload -> 188 baytli paketlar. pcr (90kHz birlikda) berilsa birinchi paketga PCR qo'yiladi. */
  write(pid, payload, { pusi = true, pcr = null, psi = false, rai = false } = {}) {
    let data = psi ? Buffer.concat([Buffer.from([0x00]), payload]) : payload
    let first = true
    let off = 0
    while (off < data.length || first) {
      const wantPcr = first && pcr !== null
      const avail = 184 - (wantPcr ? 8 : 0)
      const take = Math.min(data.length - off, avail)
      const afTotal = 184 - take
      const pkt = Buffer.alloc(188, 0xff)
      pkt[0] = 0x47
      pkt[1] = ((first && pusi ? 0x40 : 0) | (pid >> 8)) & 0xff
      pkt[2] = pid & 0xff
      const hasAf = afTotal > 0
      pkt[3] = (hasAf ? 0x30 : 0x10) | this.nextCc(pid)
      if (hasAf) {
        pkt[4] = afTotal - 1
        if (afTotal > 1) {
          pkt[5] = (wantPcr ? 0x10 : 0x00) | (first && rai ? 0x40 : 0x00) // PCR + random_access
          if (wantPcr) {
            const base = BigInt(pcr)
            pkt[6] = Number((base >> 25n) & 0xffn)
            pkt[7] = Number((base >> 17n) & 0xffn)
            pkt[8] = Number((base >> 9n) & 0xffn)
            pkt[9] = Number((base >> 1n) & 0xffn)
            pkt[10] = (Number(base & 1n) << 7) | 0x7e
            pkt[11] = 0x00
          }
          // qolgani 0xff stuffing (alloc bilan to'ldirilgan)
        }
      }
      data.copy(pkt, 4 + afTotal, off, off + take)
      this.packets.push(pkt)
      off += take
      first = false
    }
  }
  buffer() {
    return Buffer.concat(this.packets)
  }
}

function pesTime(prefix, t) {
  const b = Buffer.alloc(5)
  b[0] = (prefix << 4) | (((t >> 30) & 0x07) << 1) | 1
  b[1] = (t >> 22) & 0xff
  b[2] = (((t >> 15) & 0x7f) << 1) | 1
  b[3] = (t >> 7) & 0xff
  b[4] = ((t & 0x7f) << 1) | 1
  return b
}

function pes(streamId, payload, pts, dts) {
  const hasDts = dts !== undefined
  const hdrData = hasDts ? Buffer.concat([pesTime(3, pts), pesTime(1, dts)]) : pesTime(2, pts)
  const flags = hasDts ? 0xc0 : 0x80
  const lenField = streamId >= 0xe0 ? 0 : Math.min(0xffff, 3 + hdrData.length + payload.length)
  return Buffer.concat([
    Buffer.from([0x00, 0x00, 0x01, streamId, lenField >> 8, lenField & 0xff, 0x80, flags, hdrData.length]),
    hdrData,
    payload
  ])
}

function filler(n, seed) {
  // start code (00 00 0x) hosil qilmaydigan baytlar
  const b = Buffer.alloc(n)
  let x = seed * 2654435761 + 1
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    b[i] = 0x10 + ((x >> 16) % 0xe0)
  }
  return b
}

const SC = Buffer.from([0, 0, 0, 1])

function h264Au(idr, n) {
  const parts = [SC, Buffer.from([0x09, 0xf0])]
  if (idr) parts.push(SC, SPS, SC, PPS)
  parts.push(SC, Buffer.from([idr ? 0x65 : 0x41, 0x88]), filler(idr ? 3000 : 400, n))
  return Buffer.concat(parts)
}

function hevcAu(idr, n) {
  const parts = []
  if (idr) {
    parts.push(SC, Buffer.from([0x40, 0x01]), filler(20, 1)) // VPS
    parts.push(SC, Buffer.from([0x42, 0x01]), filler(30, 2)) // SPS
    parts.push(SC, Buffer.from([0x44, 0x01]), filler(8, 3)) // PPS
  }
  parts.push(SC, Buffer.from([idr ? 0x26 : 0x02, 0x01]), filler(idr ? 3000 : 400, n))
  return Buffer.concat(parts)
}

function adtsFrame(n) {
  const payload = filler(180 + (n % 40), n + 7)
  const len = payload.length + 7
  const h = Buffer.from([
    0xff, 0xf1,
    (1 << 6) | (4 << 2) | 0, // AAC-LC, 44100, ch bit2
    (2 << 6) | ((len >> 11) & 3), // 2 kanal
    (len >> 3) & 0xff,
    ((len & 7) << 5) | 0x1f,
    0xfc
  ])
  return Buffer.concat([h, payload])
}

function ac3Frame(n) {
  return Buffer.concat([Buffer.from([0x0b, 0x77]), filler(380, n)])
}

/** { buf, secondOffsets } - secondOffsets: har soniya boshlanadigan bayt offseti. */
function build({ seconds = 2, fps = 25, withAudio = true, videoCodec = 'h264', audioCodec = 'aac' } = {}) {
  const pk = new Packetizer()
  const patBuf = pat()
  const pmtBuf = pmt({
    withAudio,
    videoType: videoCodec === 'hevc' ? 0x24 : 0x1b,
    audioType: audioCodec === 'ac3' ? 0x81 : 0x0f
  })
  const frames = Math.round(seconds * fps)
  const events = []
  for (let i = 0; i < frames; i++) events.push({ t: BASE_PTS + Math.round((i * 90000) / fps), kind: 'v', i })
  if (withAudio) {
    const audioFrameTicks = (1024 * 90000) / 44100
    const total = Math.ceil((seconds * 44100) / 1024)
    for (let j = 0; j < total; j += 4) {
      events.push({ t: BASE_PTS + Math.round(j * audioFrameTicks), kind: 'a', j, n: Math.min(4, total - j) })
    }
  }
  events.sort((a, b) => a.t - b.t || (a.kind === 'v' ? -1 : 1))
  const secondOffsets = []
  const gop = Math.round(fps)
  for (const ev of events) {
    if (ev.kind === 'v') {
      const idr = ev.i % gop === 0
      if (idr) {
        secondOffsets.push(pk.packets.length * 188)
        pk.write(0, patBuf, { psi: true })
        pk.write(PMT_PID, pmtBuf, { psi: true })
      }
      const au = videoCodec === 'hevc' ? hevcAu(idr, ev.i) : h264Au(idr, ev.i)
      const pts = ev.t
      pk.write(VIDEO_PID, pes(0xe0, au, pts, pts), { pcr: Math.max(0, pts - 9000), rai: idr })
    } else {
      const frs = []
      for (let k = 0; k < ev.n; k++) frs.push(audioCodec === 'ac3' ? ac3Frame(ev.j + k) : adtsFrame(ev.j + k))
      pk.write(AUDIO_PID, pes(audioCodec === 'ac3' ? 0xbd : 0xc0, Buffer.concat(frs), ev.t))
    }
  }
  return { buf: pk.buffer(), secondOffsets }
}

export function generateTs(opts = {}) {
  return build(opts).buf
}

export function generateBrokenTs(size = 20000) {
  const b = Buffer.alloc(size)
  let x = 12345
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    let v = (x >> 16) & 0xff
    if (v === 0x47) v = 0x48
    b[i] = v
  }
  // bir nechta tasodifiy 0x47 (188 qadamda emas)
  for (const p of [77, 1500, 4001, 9999, 15000]) b[p] = 0x47
  return b
}

/** mux.js bilan sintetik TS'dan init + ~soniyalik media segmentlar ajratadi (DASH testlari uchun). */
export function makeFragmentedMp4Parts(opts = {}) {
  const muxjs = require('mux.js')
  const { buf, secondOffsets } = build({ seconds: 3, ...opts })
  const tx = new muxjs.mp4.Transmuxer({ keepOriginalTimestamps: false })
  let init = null
  const segments = []
  tx.on('data', (seg) => {
    if (!init) init = Buffer.from(seg.initSegment)
    segments.push(Buffer.from(seg.data))
  })
  const bounds = [...secondOffsets, buf.length]
  for (let i = 0; i < bounds.length - 1; i++) {
    tx.push(buf.subarray(bounds[i], bounds[i + 1]))
    tx.flush()
  }
  return { init, segments }
}

// Oqim belgisi: navy yumaloq kvadrat, oq play + pastga strelka.
// Natija: assets/icon.png, build/icon.png (1024), build/icon.ico (16..256). Bog'liqliksiz (faqat node:zlib).
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tri = (a, b, c) => (x, y) => {
  const s = (p, q) => (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (y - q[1])
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a)
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}
const rect = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1
const R = 224
const bg = (x, y) => {
  const cx = Math.min(Math.max(x, R), 1024 - R), cy = Math.min(Math.max(y, R), 1024 - R)
  return (x - cx) ** 2 + (y - cy) ** 2 <= R * R
}
const glyph = [
  tri([300, 230], [300, 590], [610, 410]),
  rect(690, 250, 770, 500),
  tri([610, 480], [850, 480], [730, 630]),
  rect(250, 740, 774, 810)
]
function render(n) {
  const ss = n >= 512 ? 2 : 4
  const raw = Buffer.alloc(n * (n * 4 + 1))
  for (let py = 0; py < n; py++) {
    raw[py * (n * 4 + 1)] = 0
    for (let px = 0; px < n; px++) {
      let a = 0, w = 0
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) / n) * 1024, y = ((py + (sy + 0.5) / ss) / n) * 1024
          if (bg(x, y)) { a++; if (glyph.some((f) => f(x, y))) w++ }
        }
      const t = ss * ss, o = py * (n * 4 + 1) + 1 + px * 4
      if (a === 0) continue
      const k = w / a // oq ulushi
      raw[o] = Math.round(15 + (255 - 15) * k)
      raw[o + 1] = Math.round(30 + (255 - 30) * k)
      raw[o + 2] = Math.round(70 + (255 - 70) * k)
      raw[o + 3] = Math.round((a / t) * 255)
    }
  }
  return png(n, raw)
}
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
  return Buffer.concat([len, td, c])
}
function png(n, raw) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
mkdirSync(join(root, 'assets'), { recursive: true }); mkdirSync(join(root, 'build'), { recursive: true })
const big = render(1024)
writeFileSync(join(root, 'assets/icon.png'), big); writeFileSync(join(root, 'build/icon.png'), big)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const imgs = sizes.map(render)
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
let off = 6 + 16 * sizes.length
const dir = sizes.map((z, i) => {
  const e = Buffer.alloc(16); e[0] = e[1] = z >= 256 ? 0 : z; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6)
  e.writeUInt32LE(imgs[i].length, 8); e.writeUInt32LE(off, 12); off += imgs[i].length; return e
})
writeFileSync(join(root, 'build/icon.ico'), Buffer.concat([head, ...dir, ...imgs]))
console.log('ok')

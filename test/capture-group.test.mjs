// Ushlash guruhlash (master/media), URL maskalash va muddat: sof funksiyalar (electron'siz).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const outDir = join(root, '.test-build-capture')
let g, v
before(() => {
  rmSync(outDir, { recursive: true, force: true })
  const program = ts.createProgram([join(root, 'src/main/capture/grouping.ts'), join(root, 'src/main/capture/variants.ts')], {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'), skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true
  })
  program.emit()
  const req = createRequire(import.meta.url)
  g = req(join(outDir, 'main/capture/grouping.js'))
  v = req(join(outDir, 'main/capture/variants.js'))
})
after(() => rmSync(outDir, { recursive: true, force: true }))

const BASE = 'https://cdn.example.test/v/abc/'
const sign = (name) => `${BASE}${name}?e=1900000000&h=SECRETHASH${name.length}`
const hdr = { referer: 'https://x.test/' }
const entry = (url, over = {}) => ({ id: url, url, kind: 'hls', variants: [], tabId: 1, requestHeaders: {}, ...over })

test('maskUrl hides token values, keeps names', () => {
  const m = g.maskUrl(sign('index.m3u8'))
  assert.match(m, /e=\*\*\*&h=\*\*\*/)
  assert.ok(!m.includes('SECRETHASH'))
  assert.ok(g.maskUrl('https://a.test/x.m3u8?foo=bar').includes('foo=bar'))
})

test('urlKey ignores token values', () => {
  assert.equal(g.urlKey('https://a.test/x.m3u8?e=1&h=A'), g.urlKey('https://a.test/x.m3u8?h=B&e=2'))
  assert.notEqual(g.urlKey('https://a.test/x.m3u8?e=1'), g.urlKey('https://a.test/y.m3u8?e=1'))
})

test('stripQuality / qualityHeight', () => {
  assert.equal(g.stripQuality('https://a.test/p/video_720p.m3u8?e=1'), 'https://a.test/p/video.m3u8?e=1')
  assert.equal(g.stripQuality('https://a.test/p/video-480p.m3u8'), 'https://a.test/p/video.m3u8')
  assert.equal(g.stripQuality('https://a.test/p/1080p/index.m3u8'), 'https://a.test/p/index.m3u8')
  assert.equal(g.stripQuality('https://a.test/p/video.m3u8'), null)
  assert.equal(g.qualityHeight('https://a.test/p/video_240p.m3u8'), 240)
  assert.equal(g.qualityHeight('https://a.test/p/720p/i.m3u8'), 720)
  assert.equal(g.qualityHeight('https://a.test/p/video.m3u8'), null)
})

test('master + 4 media playlists -> one entry with 4 variants', () => {
  const master = entry(sign('video.m3u8'))
  const list = [master]
  for (const q of [240, 480, 720, 1080]) {
    const p = g.placeMedia(list, sign(`video_${q}p.m3u8`), hdr)
    assert.ok(p && p.via === 'master' && p.target === master)
  }
  assert.equal(master.variants.length, 4)
  assert.deepEqual(master.variants.map((x) => x.height), [1080, 720, 480, 240])
  // takror (boshqa token) qayta qo'shilmaydi
  const again = g.placeMedia(list, `${BASE}video_720p.m3u8?e=1900000999&h=OTHER`, hdr)
  assert.equal(again.addedVariant, false)
  assert.equal(master.variants.length, 4)
})

test('master that already lists the variant is not duplicated', () => {
  const parsed = v.parseHlsMaster(
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\nvideo_720p.m3u8?e=1900000000&h=SECRETHASH15\n`,
    sign('video.m3u8'), hdr)
  const master = entry(sign('video.m3u8'), { variants: parsed.variants })
  const p = g.placeMedia([master], sign('video_720p.m3u8'), hdr)
  assert.equal(p.addedVariant, false)
  assert.equal(master.variants.length, 1)
})

test('media playlists without master group together; master arriving later absorbs them', () => {
  const list = []
  const first = entry(sign('video_240p.m3u8'), { variants: [{ kind: 'video', height: 240, url: sign('video_240p.m3u8'), headers: hdr }], groupBase: g.urlKey(g.stripQuality(sign('video_240p.m3u8'))) })
  list.push(first)
  const p = g.placeMedia(list, sign('video_480p.m3u8'), hdr)
  assert.ok(p && p.via === 'group' && p.target === first)
  assert.equal(first.variants.length, 2)
  const abs = g.absorbableMedia(list, sign('video.m3u8'), [])
  assert.deepEqual(abs.map((e) => e.id), [first.id])
})

test('lone media without quality token: no placement (single "asl sifat" entry)', () => {
  assert.equal(g.placeMedia([], sign('index.m3u8'), hdr), null)
  assert.equal(g.placeMedia([entry(sign('other.m3u8'))], sign('index.m3u8'), hdr), null)
})

test('parseExpiry', () => {
  const now = 1_800_000_000_000
  const u = (e) => `https://a.test/x.m3u8?e=${e}&h=zz`
  const past = g.parseExpiry(u(1_799_999_000), now)
  assert.ok(past.expired && past.soon)
  const soon = g.parseExpiry(u(1_800_000_060), now)
  assert.ok(!soon.expired && soon.soon && soon.remainingSec === 60)
  const far = g.parseExpiry(u(1_800_003_600), now)
  assert.ok(!far.soon && far.remainingSec === 3600)
  assert.equal(g.parseExpiry('https://a.test/x.m3u8', now), null)
  assert.equal(g.parseExpiry('https://a.test/x.m3u8?e=abc', now), null)
  assert.equal(g.parseExpiry('https://a.test/x.m3u8?expires=1800000500&x=1', now).remainingSec, 500)
  assert.equal(g.parseExpiry('https://a.test/x.m3u8?exp=1800000500000', now).remainingSec, 500)
})

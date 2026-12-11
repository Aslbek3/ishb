// JS remux (ffmpeg'siz) testlari: sintetik TS -> mux.js -> fMP4, DASH birlashtirish, validatorlar.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { generateBrokenTs, generateTs, makeFragmentedMp4Parts } from './tsgen.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const req = createRequire(import.meta.url)
const muxjs = req('mux.js')

let work, remux, validate, ErrorCode
let n = 0
const tmp = (name) => join(work, `${++n}-${name}`)

before(() => {
  work = mkdtempSync(join(tmpdir(), 'oqim-remux-'))
  const outDir = join(work, 'js')
  const program = ts.createProgram(
    [
      join(root, 'src/main/download/remuxJs.ts'),
      join(root, 'src/main/download/validate.ts'),
      join(root, 'src/shared/errors.ts')
    ],
    {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'),
      skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true
    }
  )
  program.emit()
  // outDir node_modules'dan tashqarida: mux.js'ni topishi uchun symlink o'rniga NODE_PATH
  process.env.NODE_PATH = join(root, 'node_modules')
  req('node:module').Module._initPaths()
  remux = req(join(outDir, 'main/download/remuxJs.js'))
  validate = req(join(outDir, 'main/download/validate.js'))
  ErrorCode = req(join(outDir, 'shared/errors.js')).ErrorCode
})
after(() => rmSync(work, { recursive: true, force: true }))

function writeTs(opts) {
  const p = tmp('in.ts')
  writeFileSync(p, generateTs(opts))
  return p
}

test('detectTsCodecs: h264+aac, hevc, ac3, audio yo\'q', () => {
  let c = remux.detectTsCodecs(generateTs())
  assert.equal(c.video, 'h264')
  assert.equal(c.audio, 'aac')
  assert.equal(c.pids.video, 0x100)
  assert.equal(c.pids.audio, 0x101)
  c = remux.detectTsCodecs(generateTs({ videoCodec: 'hevc' }))
  assert.equal(c.video, 'other')
  assert.equal(c.audio, 'aac')
  c = remux.detectTsCodecs(generateTs({ audioCodec: 'ac3' }))
  assert.equal(c.video, 'h264')
  assert.equal(c.audio, 'other')
  c = remux.detectTsCodecs(generateTs({ withAudio: false }))
  assert.equal(c.video, 'h264')
  assert.equal(c.audio, null)
  c = remux.detectTsCodecs(generateBrokenTs())
  assert.equal(c.video, null)
  assert.equal(c.audio, null)
})

test('remuxHlsTs: h264+aac -> yaroqli fMP4 (~2s), mux.js bilan qayta o\'qiladi', async () => {
  const inp = writeTs({ seconds: 2 })
  const out = tmp('out.mp4')
  const prog = []
  const r = await remux.remuxHlsTs({ inputTs: inp, outMp4: out, onProgress: (p) => prog.push(p) })
  assert.deepEqual({ container: r.container, outPath: r.outPath, warning: r.warning }, { container: 'mp4', outPath: out, warning: undefined })
  assert.equal(existsSync(inp), false, 'kirish muvaffaqiyatdan keyin o\'chirilishi kerak')
  assert.equal(prog.at(-1), 1)
  const v = await validate.validateMp4(out)
  assert.equal(v.ok, true, v.reason)
  assert.ok(Math.abs(v.duration - 2) <= 0.5, `duration=${v.duration}`)
  const vo = await validate.validateOutput(out)
  assert.equal(vo.kind, 'mp4')
  assert.equal(vo.ok, true)
  // mux.js qayta o'qish: ftyp, moov(trak x2), moof/mdat; video 320x240
  const bytes = new Uint8Array(readFileSync(out))
  const boxes = muxjs.mp4.tools.inspect(bytes)
  const types = boxes.map((b) => b.type)
  assert.deepEqual(types.slice(0, 2), ['ftyp', 'moov'])
  assert.ok(types.includes('moof') && types.includes('mdat'))
  const moov = boxes.find((b) => b.type === 'moov')
  const traks = moov.boxes.filter((b) => b.type === 'trak')
  assert.equal(traks.length, 2)
  const tkhd = traks.map((t) => t.boxes.find((b) => b.type === 'tkhd')).find((t) => t.width > 0)
  assert.equal(tkhd.width, 320)
  assert.equal(tkhd.height, 240)
  // namunalar soni: 50 video kadr
  const vTrackId = tkhd.trackId
  let vSamples = 0
  for (const b of boxes.filter((x) => x.type === 'moof')) {
    for (const traf of b.boxes.filter((x) => x.type === 'traf')) {
      const tfhd = traf.boxes.find((x) => x.type === 'tfhd')
      if (tfhd.trackId !== vTrackId) continue
      for (const trun of traf.boxes.filter((x) => x.type === 'trun')) vSamples += trun.samples.length
    }
  }
  assert.equal(vSamples, 50)
})

test('remuxHlsTs: ko\'p fragmentli (kichik flushBytes), 20 s, davomiylik saqlanadi', async () => {
  const inp = writeTs({ seconds: 20 })
  const out = tmp('multi.mp4')
  await remux.remuxHlsTs({ inputTs: inp, outMp4: out, flushBytes: 30000 })
  const boxes = muxjs.mp4.tools.inspect(new Uint8Array(readFileSync(out)))
  assert.ok(boxes.filter((b) => b.type === 'moof').length > 5)
  const v = await validate.validateMp4(out)
  assert.equal(v.ok, true, v.reason)
  assert.ok(Math.abs(v.duration - 20) <= 0.7, `duration=${v.duration}`)
})

test('remuxHlsTs: audio yo\'q (faqat video) ham mp4 bo\'ladi', async () => {
  const inp = writeTs({ seconds: 2, withAudio: false })
  const out = tmp('v.mp4')
  const r = await remux.remuxHlsTs({ inputTs: inp, outMp4: out })
  assert.equal(r.container, 'mp4')
  assert.equal((await validate.validateMp4(out)).ok, true)
})

for (const [name, opts] of [
  ['HEVC', { videoCodec: 'hevc' }],
  ['AC-3', { audioCodec: 'ac3' }]
]) {
  test(`remuxHlsTs: ${name} transmux qilinmaydi -> .ts + UNSUPPORTED_CODEC`, async () => {
    const inp = writeTs({ seconds: 2, ...opts })
    const original = readFileSync(inp)
    const out = tmp('x.mp4')
    const r = await remux.remuxHlsTs({ inputTs: inp, outMp4: out })
    assert.equal(r.container, 'ts')
    assert.equal(r.warning, ErrorCode.UNSUPPORTED_CODEC)
    assert.equal(r.outPath, out.replace(/\.mp4$/, '.ts'))
    assert.equal(existsSync(out), false)
    assert.ok(readFileSync(r.outPath).equals(original))
    const v = await validate.validateTs(r.outPath)
    assert.equal(v.ok, true, v.reason)
    assert.equal((await validate.validateOutput(r.outPath)).kind, 'ts')
  })
}

test('concatDash: init + 2 media segment -> yaroqli mp4', async () => {
  const { init, segments } = makeFragmentedMp4Parts()
  assert.ok(init && segments.length >= 2)
  const files = [init, segments[0], segments[1]].map((b, i) => {
    const p = tmp(`seg${i}.m4s`)
    writeFileSync(p, b)
    return p
  })
  const out = tmp('dash.mp4')
  const r = await remux.concatDash({ files, outMp4: out })
  assert.equal(r.outPath, out)
  assert.equal(statSync(out).size, init.length + segments[0].length + segments[1].length)
  const v = await validate.validateMp4(out)
  assert.equal(v.ok, true, v.reason)
  assert.ok(v.duration > 0.5)
})

test('concatDash: bitta fayl (init+segmentlar) ko\'chiriladi', async () => {
  const { init, segments } = makeFragmentedMp4Parts()
  const p = tmp('single.mp4')
  writeFileSync(p, Buffer.concat([init, ...segments]))
  const out = tmp('single-out.mp4')
  await remux.concatDash({ files: [p], outMp4: out })
  assert.equal((await validate.validateMp4(out)).ok, true)
})

test('concatDash: init yo\'q (media segment birinchi) -> DASH_NO_INIT', async () => {
  const { init, segments } = makeFragmentedMp4Parts()
  const a = tmp('m0.m4s')
  const b = tmp('m1.m4s')
  writeFileSync(a, segments[0])
  writeFileSync(b, segments[1])
  const out = tmp('noinit.mp4')
  await assert.rejects(
    remux.concatDash({ files: [a, b], outMp4: out }),
    (e) => e.name === 'OqimError' && e.code === ErrorCode.DASH_NO_INIT
  )
  assert.equal(existsSync(out), false)
  assert.ok(init)
})

test('buzilgan kirishlar: garbage TS, uzilgan mp4, bo\'sh fayl', async () => {
  const g = tmp('garbage.ts')
  writeFileSync(g, generateBrokenTs())
  const vt = await validate.validateTs(g)
  assert.equal(vt.ok, false)
  assert.equal((await validate.validateOutput(g)).ok, false)

  const { init, segments } = makeFragmentedMp4Parts()
  const full = Buffer.concat([init, ...segments])
  assert.equal((await (async () => { const p = tmp('full.mp4'); writeFileSync(p, full); return validate.validateMp4(p) })()).ok, true)
  const cut = tmp('cut.mp4')
  writeFileSync(cut, full.subarray(0, 40)) // ftyp + moov'ning boshi, to'liq emas
  const vm = await validate.validateMp4(cut)
  assert.equal(vm.ok, false)
  assert.ok(vm.reason)
  const cut2 = tmp('cut2.mp4')
  writeFileSync(cut2, full.subarray(0, init.length + 100)) // moov bor, lekin moof uzilgan
  assert.equal((await validate.validateMp4(cut2)).ok, false)

  const empty = tmp('empty.mp4')
  writeFileSync(empty, Buffer.alloc(0))
  assert.equal((await validate.validateMp4(empty)).ok, false)
  assert.equal((await validate.validateTs(empty)).ok, false)
  const vo = await validate.validateOutput(empty)
  assert.equal(vo.ok, false)
  await assert.rejects(
    validate.assertValidOutput(empty),
    (e) => e.name === 'OqimError' && e.code === ErrorCode.BAD_OUTPUT
  )
  await assert.rejects(validate.assertValidOutput(g), (e) => e.code === ErrorCode.BAD_OUTPUT)
})

test('sniffContainer: webm / mp4 / ts', async () => {
  const w = tmp('a.webm')
  writeFileSync(w, Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(100)]))
  assert.equal(await validate.sniffContainer(w), 'webm')
  assert.equal((await validate.validateOutput(w)).ok, true)
  const t = tmp('a.ts')
  writeFileSync(t, generateTs())
  assert.equal(await validate.sniffContainer(t), 'ts')
})

test('abort: katta (120 s) TS remux o\'rtasida to\'xtatiladi, qisman chiqish o\'chadi', async () => {
  const inp = writeTs({ seconds: 120 })
  const out = tmp('abort.mp4')
  const ac = new AbortController()
  const p = remux.remuxHlsTs({
    inputTs: inp, outMp4: out, signal: ac.signal, flushBytes: 100000,
    onProgress: (x) => { if (x !== null && x > 0.2) ac.abort() }
  })
  await assert.rejects(p, (e) => e.name === 'AbortError')
  assert.equal(existsSync(out), false)
  assert.equal(existsSync(inp), true, 'abort paytida kirish saqlanadi')
})

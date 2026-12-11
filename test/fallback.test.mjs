// Zaxira rejim (ffmpeg ishlamaydi): yt-dlp native + JS remux, navbat orqali, real yt-dlp bilan.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { startServers } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const M = 'http://127.0.0.1:8101'
const YTDLP = process.env.OQIM_TEST_YTDLP || 'C:/Users/aslbe/AppData/Local/Temp/claude/s/369845221717/scratchpad/bin-dl/yt-dlp.exe'
const haveYtdlp = existsSync(YTDLP)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let servers, work, build, DownloadQueue, ErrorCode, validate
const queues = []

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'oqim-fb-'))
  // node_modules (mux.js) topilishi uchun loyiha ichida quriladi
  build = join(root, '.test-build', `fb-${process.pid}`)
  mkdirSync(build, { recursive: true })
  const program = ts.createProgram(
    [join(root, 'src/main/download/queue.ts'), join(root, 'src/shared/errors.ts'), join(root, 'src/main/download/validate.ts')],
    { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir: build, rootDir: join(root, 'src'), skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true }
  )
  program.emit()
  const req = createRequire(join(build, 'x.js'))
  DownloadQueue = req('./main/download/queue.js').DownloadQueue
  ErrorCode = req('./shared/errors.js').ErrorCode
  validate = req('./main/download/validate.js')
  servers = await startServers()
})
after(async () => {
  for (const q of queues) for (const t of q.list()) q.cancel(t.id)
  await sleep(400)
  await servers.stop()
  rmSync(work, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
})

const BLOCKED = { remuxEngine: 'js', ffmpeg: 'blocked', ffprobe: 'blocked', detail: 'Application Control', checkedAt: Date.now() }
let n = 0
function makeQueue() {
  const dir = join(work, `d${++n}`)
  const q = new DownloadQueue({
    file: join(dir, 'downloads.json'),
    getSettings: () => ({ lang: 'uz', downloadDir: join(dir, 'out'), fileTemplate: '{sarlavha}' }),
    defaultDir: () => join(dir, 'out'),
    // ffmpeg/ffprobe yo'llari ATAYLAB mavjud emas: zaxira yo'l ularni umuman ishlatmasligi kerak
    ensureBins: async () => ({ ytdlp: YTDLP, ffmpeg: join(dir, 'no-ffmpeg.exe'), ffprobe: join(dir, 'no-ffprobe.exe') }),
    engine: () => BLOCKED
  })
  queues.push(q)
  return { q, dir }
}
const req = (path, over = {}) => ({ tabId: 1, source: 'net', url: `${M}${path}`, headers: { cookie: 'sid=oqim123' }, kind: 'hls', quality: null, title: 'clip', pageUrl: M + '/', ...over })
async function until(fn, ms = 60000) {
  const end = Date.now() + ms
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100) }
  throw new Error('timeout')
}
const finished = (q, id) => until(() => ['done', 'failed', 'cancelled'].includes(q.get(id).status) && q.get(id))

test('1. HLS H.264+AAC: yt-dlp native + mux.js → haqiqiy mp4, ogohlantirish bilan', { skip: !haveYtdlp }, async () => {
  const { q } = makeQueue()
  const from = servers.log.length
  const t = q.add(req('/tsreal/h264/index.m3u8'))
  const done = await finished(q, t.id)
  assert.equal(done.status, 'done', `${done.errorCode} ${done.errorDetail}`)
  assert.ok(done.outputPath.endsWith('.mp4'), done.outputPath)
  assert.ok(done.warnings.includes(ErrorCode.REMUX_JS_FALLBACK))
  assert.ok(!done.warnings.includes(ErrorCode.UNSUPPORTED_CODEC))
  const v = await validate.validateMp4(done.outputPath)
  assert.ok(v.ok, v.reason)
  assert.ok(v.duration > 1, `davomiylik ${v.duration}`)
  const hit = servers.log.slice(from).find((r) => r.url.startsWith('/tsreal/h264/seg'))
  assert.match(hit.headers.cookie ?? '', /sid=oqim123/)
  assert.ok(!existsSync(`${done.outputPath.replace(/\.mp4$/, '')}.raw.ts`), 'vaqtincha .ts o‘chirilgan')
})

test('2. HLS HEVC: kodek JS bilan ishlanmaydi → .ts saqlanadi, UNSUPPORTED_CODEC', { skip: !haveYtdlp }, async () => {
  const { q } = makeQueue()
  const t = q.add(req('/tsreal/hevc/index.m3u8'))
  const done = await finished(q, t.id)
  assert.equal(done.status, 'done', `${done.errorCode} ${done.errorDetail}`)
  assert.ok(done.outputPath.endsWith('.ts'), done.outputPath)
  assert.ok(done.warnings.includes(ErrorCode.UNSUPPORTED_CODEC) && done.warnings.includes(ErrorCode.REMUX_JS_FALLBACK))
  assert.ok((await validate.validateTs(done.outputPath)).ok)
})

test('3. buzilgan HLS segmentlar → BAD_OUTPUT (FFMPEG_FAIL emas)', { skip: !haveYtdlp }, async () => {
  const { q } = makeQueue()
  const t = q.add(req('/tsreal/broken/index.m3u8'))
  const done = await finished(q, t.id)
  assert.equal(done.status, 'failed')
  assert.equal(done.errorCode, ErrorCode.BAD_OUTPUT, done.errorDetail)
  assert.ok(!existsSync(done.outputPath) && !existsSync(done.outputPath.replace(/\.mp4$/, '.ts')))
})

test('4. oddiy fMP4 fayl: ffmpeg\'siz tekshirilib saqlanadi', async () => {
  const { q } = makeQueue()
  const t = q.add(req('/realmp4/video.mp4', { kind: 'file', headers: {} }))
  const done = await finished(q, t.id)
  assert.equal(done.status, 'done', `${done.errorCode} ${done.errorDetail}`)
  assert.ok(done.outputPath.endsWith('.mp4'))
  assert.ok((await validate.validateMp4(done.outputPath)).ok)
  assert.ok(done.warnings.includes(ErrorCode.REMUX_JS_FALLBACK))
})

test('5. fayl mp4 emas (axlat) → BAD_OUTPUT', async () => {
  const { q } = makeQueue()
  const t = q.add(req('/plain/video.mp4', { kind: 'file', headers: {} }))
  const done = await finished(q, t.id)
  assert.equal(done.status, 'failed')
  assert.equal(done.errorCode, ErrorCode.BAD_OUTPUT)
})

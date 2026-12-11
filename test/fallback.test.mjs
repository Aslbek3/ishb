// Zaxira rejim (ffmpeg ishlamaydi): yt-dlp native + JS remux, navbat orqali, real yt-dlp bilan.
import rawTest, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { startServers } from './server.mjs'
import { ctx, dumpArtifacts, makeWaitForState, maybeRepeat, recordStep } from './helpers.mjs'

maybeRepeat(fileURLToPath(import.meta.url))

const root = resolve(fileURLToPath(import.meta.url), '../..')
let M = ''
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
  M = servers.main
})
after(async () => {
  for (const q of queues) for (const t of q.list()) q.cancel(t.id)
  await sleep(400)
  await servers.stop()
  rmSync(work, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
})

// Yiqilganda artefakt yoziladi (test/.artifacts/)
function test(name, opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {} }
  rawTest(name, opts, async (t) => {
    ctx.task = null
    try {
      await fn(t)
      recordStep(name)
    } catch (e) {
      recordStep(name, e)
      const dir = await dumpArtifacts(name, { error: String(e?.message ?? e) }).catch(() => '?')
      console.log('ARTEFAKT:', dir)
      throw e
    }
  })
}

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
  ctx.dir = join(dir, 'out')
  ctx.validate = (p) => validate.validateOutput(p)
  return { q, dir }
}
const req = (path, over = {}) => ({ tabId: 1, source: 'net', url: `${M}${path}`, headers: { cookie: 'sid=oqim123' }, kind: 'hls', quality: null, title: 'clip', pageUrl: M + '/', ...over })
// Holat kutish (vaqt emas): oxirgi holat/artefakt uchun ctx yangilanadi
// Faol va bayt kelgan holatni kutadi (sovuq yt-dlp start uchun uzoq muddat)
async function activeWithBytes(q, id, ms = 120000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const t = q.get(id)
    ctx.task = t
    if (t.status === 'active' && t.bytesDone > 0) return t
    if (['done', 'failed', 'cancelled'].includes(t.status)) throw new Error(`faol holatga yetmadi: ${t.status} ${t.errorCode} ${t.errorDetail}`)
    await sleep(100)
  }
  throw new Error(`activeWithBytes vaqt tugadi: ${JSON.stringify(q.get(id))}`)
}
const finished = (q, id, ms = 120000) => makeWaitForState((i) => q.get(i))(id, ['done', 'failed', 'cancelled'], ms)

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

test('6. native: pauza .part ni saqlaydi, davom ettirish davom etadi (qaytadan boshlamaydi, foiz tushmaydi)', { skip: !haveYtdlp }, async () => {
  const { q } = makeQueue()
  const bytes = []
  q.on('progress', (e) => bytes.push({ s: e.status, b: e.bytesDone }))
  const t = q.add(req('/tsreal/h264/index.m3u8?step=2500'))
  await activeWithBytes(q, t.id)
  q.pause(t.id)
  await makeWaitForState((i) => q.get(i))(t.id, ['paused'], 30000)
  const raw = t.outputPath.replace(/\.mp4$/, '') + '.raw'
  const dir = join(t.outputPath, '..')
  const left = readdirSync(dir).filter((n) => n.startsWith(basename(raw) + '.'))
  assert.ok(left.some((n) => n.endsWith('.part')), `.part saqlanishi kerak: ${left}`)
  const pausedBytes = q.get(t.id).bytesDone
  assert.ok(pausedBytes > 0)
  const mark = bytes.length
  q.resume(t.id)
  const done = await finished(q, t.id)
  assert.equal(done.status, 'done', `${done.errorCode} ${done.errorDetail}`)
  assert.ok(!done.warnings.includes(ErrorCode.RESUMED_FROM_SCRATCH), 'davom ettirildi, qaytadan boshlanmadi')
  assert.ok((await validate.validateMp4(done.outputPath)).ok)
  const after = bytes.slice(mark).filter((x) => x.s === 'active').map((x) => x.b)
  assert.ok(after.length > 0 && after.every((b) => b >= pausedBytes), `foiz pauzadan keyin tushmasligi kerak: ${pausedBytes} -> ${after}`)
})

test('7. native: bekor qilish .part ni ham o‘chiradi', { skip: !haveYtdlp }, async () => {
  const { q } = makeQueue()
  const t = q.add(req('/tsreal/h264/index.m3u8?step=2500'))
  await activeWithBytes(q, t.id)
  q.cancel(t.id)
  await makeWaitForState((i) => q.get(i))(t.id, ['cancelled'], 30000)
  await sleep(500)
  const dir = join(t.outputPath, '..')
  assert.deepEqual(readdirSync(dir), [])
})

test('8. engineMode: js — ffmpeg umuman chaqirilmaydi; ffmpeg — majburan ffmpeg yo‘li', async () => {
  const calls = []
  const mk = (mode, engine) => {
    const dir = join(work, `m${++n}`)
    const q = new DownloadQueue({
      file: join(dir, 'downloads.json'),
      getSettings: () => ({ lang: 'uz', downloadDir: join(dir, 'out'), fileTemplate: '{sarlavha}', engineMode: mode }),
      defaultDir: () => join(dir, 'out'),
      ensureBins: async () => ({ ytdlp: 'y', ffmpeg: 'f', ffprobe: 'p' }),
      engine: () => engine,
      ytdlp: async () => { calls.push('ytdlp'); throw new Error('stop') },
      stream: async () => { calls.push('ffmpeg-stream'); throw new Error('stop') }
    })
    queues.push(q)
    return q
  }
  const OK = { remuxEngine: 'ffmpeg', ffmpeg: 'ok', ffprobe: 'ok', detail: null, checkedAt: 1 }
  const q1 = mk('js', OK)
  const a = q1.add(req('/tsreal/h264/index.m3u8'))
  await finished(q1, a.id)
  const q2 = mk('ffmpeg', BLOCKED)
  const b = q2.add(req('/tsreal/h264/index.m3u8'))
  await finished(q2, b.id)
  const q3 = mk('auto', BLOCKED)
  const c = q3.add(req('/tsreal/h264/index.m3u8'))
  await finished(q3, c.id)
  assert.deepEqual(calls, ['ytdlp', 'ffmpeg-stream', 'ytdlp'])
})

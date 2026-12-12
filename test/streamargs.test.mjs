// ffmpeg argumentlari, HTTP xato xaritasi va yuklash jurnali testlari (ffmpeg ishga tushirilmaydi).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { startServers } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let work, build, servers, M, S, Q, E, D
const queues = []

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'oqim-sa-'))
  build = join(root, '.test-build', `sa-${process.pid}`)
  mkdirSync(build, { recursive: true })
  ts.createProgram(
    [join(root, 'src/main/download/queue.ts'), join(root, 'src/main/download/streamJob.ts'), join(root, 'src/main/download/dlog.ts'), join(root, 'src/shared/errors.ts')],
    { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir: build, rootDir: join(root, 'src'), skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true }
  ).emit()
  const req = createRequire(import.meta.url)
  S = req(join(build, 'main/download/streamJob.js'))
  Q = req(join(build, 'main/download/queue.js'))
  D = req(join(build, 'main/download/dlog.js'))
  E = req(join(build, 'shared/errors.js')).ErrorCode
  servers = await startServers()
  M = servers.main
})
after(async () => {
  for (const q of queues) for (const t of q.list()) q.cancel(t.id)
  await sleep(300)
  await servers.stop()
  rmSync(work, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
})

const H = { 'User-Agent': 'Mozilla/5.0 Exact UA/1', Referer: 'https://www.example.com/watch/1', Cookie: 'a=1; b=two', Origin: 'https://www.example.com' }
const val = (args, flag) => args[args.indexOf(flag) + 1]

test('ffmpeg args: -user_agent / -referer aniq, -headers da takrorlanmaydi', () => {
  const a = S.buildFfmpegArgs({ headers: H, inputs: ['https://cdn.video.example.com/x/index.m3u8'], hls: true, maps: [], bsf: false, outPath: 'o.mp4' })
  assert.equal(val(a, '-user_agent'), H['User-Agent'])
  assert.equal(val(a, '-referer'), H.Referer)
  const hdr = val(a, '-headers')
  assert.ok(hdr.includes('Origin: https://www.example.com'))
  assert.ok(!/user-agent|referer|cookie/i.test(hdr))
})

test('ffmpeg args: -cookies name=value; path=/; domain=.example.com', () => {
  const a = S.buildFfmpegArgs({ headers: H, inputs: ['https://cdn.video.example.com/x/index.m3u8'], hls: true, maps: [], bsf: false, outPath: 'o.mp4' })
  assert.equal(val(a, '-cookies'), 'a=1; path=/; domain=.example.com\nb=two; path=/; domain=.example.com\n')
})

test('ffmpeg args: hls -> -allowed_extensions ALL; dash -> yo‘q', () => {
  const h = S.buildFfmpegArgs({ headers: {}, inputs: ['https://e.com/a.m3u8'], hls: true, maps: [], bsf: false, outPath: 'o.mp4' })
  assert.equal(val(h, '-allowed_extensions'), 'ALL')
  const d = S.buildFfmpegArgs({ headers: {}, inputs: ['https://e.com/a.mpd'], hls: false, maps: [], bsf: false, outPath: 'o.mp4' })
  assert.ok(!d.includes('-allowed_extensions'))
  assert.ok(!d.includes('-user_agent') && !d.includes('-cookies'))
})

test('ffmpeg stderr xaritasi: 403/401/404/5xx; TOKEN_EXPIRED emas', () => {
  const m = S.mapStderr
  assert.equal(m('[http @ 0x1] HTTP error 403 Forbidden\n[in#0] Error opening input').code, E.HTTP_403)
  assert.equal(m('Server returned 403 Forbidden (access denied)').code, E.HTTP_403)
  assert.equal(m('Server returned 401 Unauthorized (authorization failed)').code, E.HTTP_401)
  assert.equal(m('Server returned 404 Not Found').code, E.HTTP_404)
  assert.equal(m('Server returned 503 Service Unavailable').code, E.HTTP_5XX)
  assert.equal(m('Server returned 410 Gone').code, E.TOKEN_EXPIRED)
  assert.equal(m('something else').code, E.FFMPEG_FAIL)
})

test('log: maxfiy parametrlar maskalanadi, cookie qiymati yozilmaydi', () => {
  const u = D.maskUrl('https://a.com/p/index.m3u8?token=SECRET&e=123&keep=1&sig=abc')
  assert.ok(!/SECRET|abc|123/.test(u) && u.includes('token=') && u.includes('keep=1'))
  const args = D.maskArgs(['-cookies', 'sid=TOPSECRET; path=/; domain=.a.com\n', '-headers', 'Origin: x\r\n', '-i', 'https://a.com/x?token=ZZZ'])
  assert.ok(!/TOPSECRET|ZZZ/.test(args))
})

test('imzolangan HLS 403 -> HTTP_403 va jurnal fayli yaratiladi', async () => {
  const dir = join(work, 'q')
  const q = new Q.DownloadQueue({
    file: join(dir, 'downloads.json'),
    getSettings: () => ({ lang: 'uz', downloadDir: join(dir, 'out'), fileTemplate: '{sarlavha}' }),
    defaultDir: () => join(dir, 'out'),
    ensureBins: async () => ({ ytdlp: 'x', ffmpeg: 'x', ffprobe: 'x' })
  })
  queues.push(q)
  const wait = async (id) => { for (let i = 0; i < 400; i++) { const s = q.get(id).status; if (s === 'failed' || s === 'done') return s; await sleep(50) } throw new Error('timeout') }
  // noto'g'ri UA -> 403
  const bad = q.add({ tabId: 1, source: 'net', url: `${M}/signed/1/index.m3u8?token=SECRETTOKEN`, headers: { 'user-agent': 'Wrong/1', cookie: 'sid=oqim123' }, kind: 'hls', quality: null, title: 't', pageUrl: M + '/' })
  assert.equal(await wait(bad.id), 'failed')
  const t = q.get(bad.id)
  assert.equal(t.errorCode, E.HTTP_403)
  assert.ok(t.logFile && existsSync(t.logFile))
  const log = readFileSync(t.logFile, 'utf8')
  assert.ok(log.includes('403'))
  assert.ok(!log.includes('SECRETTOKEN') && !log.includes('oqim123'))
  assert.ok(log.includes('token=***'))
  // to'g'ri UA/Referer/cookie -> playlist 200 (ffmpeg 'x' ishga tushmaydi: xato FFMPEG_FAIL, HTTP_403 emas)
  const ok = q.add({ tabId: 1, source: 'net', url: `${M}/signed/1/index.m3u8`, headers: { 'user-agent': 'OqimSigned/1', referer: M + '/page', cookie: 'sid=oqim123' }, kind: 'hls', quality: null, title: 't2', pageUrl: M + '/' })
  assert.equal(await wait(ok.id), 'failed')
  assert.notEqual(q.get(ok.id).errorCode, E.HTTP_403)
})

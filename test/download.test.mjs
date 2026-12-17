// Navbat/fayl yuklash testlari: real test server + haqiqiy Range yuklovchi.
// ffmpeg/finalize stub bilan almashtirilgan (OS siyosati yuklab olingan binarlarni bloklashi mumkin).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { patternBuffer, startServers } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
let M = ''
const SIZE = 6_000_000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let servers, work, build, DownloadQueue, ErrorCode
const queues = []

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'oqim-dl-'))
  // TS manbalarni (electron'siz) CommonJS'ga o'giramiz
  // node_modules (mux.js) topilishi uchun loyiha ichida quriladi
  const outDir = (build = join(root, '.test-build', `dl-${process.pid}`))
  mkdirSync(outDir, { recursive: true })
  const program = ts.createProgram([join(root, 'src/main/download/queue.ts'), join(root, 'src/shared/errors.ts')], {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'),
    skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true
  })
  program.emit()
  const req = createRequire(import.meta.url)
  DownloadQueue = req(join(outDir, 'main/download/queue.js')).DownloadQueue
  ErrorCode = req(join(outDir, 'shared/errors.js')).ErrorCode
  servers = await startServers()
  M = servers.main
})
after(async () => {
  for (const q of queues) for (const t of q.list()) q.cancel(t.id)
  await sleep(500)
  await servers.stop()
  rmSync(work, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
})

let n = 0
function makeQueue(extra = {}) {
  const dir = join(work, `d${++n}`)
  const file = join(dir, 'downloads.json')
  const q = new DownloadQueue({
    file,
    getSettings: () => ({ lang: 'uz', downloadDir: join(dir, 'out'), fileTemplate: '{sarlavha}' }),
    defaultDir: () => join(dir, 'out'),
    ensureBins: async () => ({ ytdlp: 'x', ffmpeg: 'x', ffprobe: 'x' }),
    finalize: async ({ partPath, finalPath }) => {
      await rename(partPath, finalPath)
      return { duration: 1, width: null, height: null }
    },
    ...extra
  })
  queues.push(q)
  return { q, dir, file }
}
const req = (path, over = {}) => ({ tabId: 1, source: 'manual', url: `${M}${path}`, headers: {}, kind: 'file', quality: null, title: 'test', pageUrl: M + '/', ...over })
async function until(fn, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(50) }
  throw new Error('timeout')
}
const expectedSha = (size) => {
  const h = createHash('sha256')
  for (let s = 0; s < size; s += 1 << 20) h.update(patternBuffer(s, Math.min(size, s + (1 << 20)) - 1))
  return h.digest('hex')
}
const fileSha = (p) => new Promise((res, rej) => { const h = createHash('sha256'); createReadStream(p).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej) })
const rangeReqs = (since = 0) => servers.log.slice(since).filter((r) => r.url.startsWith('/pattern') && r.headers.range && r.headers.range !== 'bytes=0-0')

test('1. fayl 16 parallel Range bilan to‘liq va to‘g‘ri yuklanadi', async () => {
  const { q } = makeQueue()
  const from = servers.log.length
  const t = q.add(req('/pattern/data.bin'))
  await until(() => q.get(t.id).status === 'done')
  assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
  const reqs = rangeReqs(from)
  assert.ok(reqs.length >= 16, `bo‘laklar soni: ${reqs.length}`)
  assert.ok(!existsSync(`${t.outputPath}.part.json`), 'holat fayli tozalangan')
})

test('2. pauza → davom: faqat qolgan bo‘laklar so‘raladi, natija to‘g‘ri', async () => {
  const { q } = makeQueue()
  const t = q.add(req('/pattern/data.bin?delay=250'))
  await until(() => q.get(t.id).progress > 0.75)
  q.pause(t.id)
  await until(() => q.get(t.id).status === 'paused')
  assert.ok(existsSync(`${t.outputPath}.part`) && existsSync(`${t.outputPath}.part.json`))
  const state = JSON.parse(readFileSync(`${t.outputPath}.part.json`, 'utf8'))
  const total = Math.ceil(SIZE / state.chunkSize)
  assert.ok(state.done.length > 0 && state.done.length < total, `${state.done.length}/${total}`)
  const from = servers.log.length
  q.resume(t.id)
  await until(() => q.get(t.id).status === 'done')
  const requested = rangeReqs(from).map((r) => Number(/bytes=(\d+)-/.exec(r.headers.range)[1]) / state.chunkSize)
  for (const c of state.done) assert.ok(!requested.includes(c), `olingan bo‘lak ${c} qayta so‘ralgan`)
  assert.equal(requested.length, total - state.done.length)
  assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
})

test('3. bekor qilish .part va holat faylini o‘chiradi', async () => {
  const { q } = makeQueue()
  const t = q.add(req('/pattern/data.bin?delay=250'))
  await until(() => q.get(t.id).progress > 0.1)
  q.cancel(t.id)
  await until(() => q.get(t.id).status === 'cancelled')
  assert.equal(q.get(t.id).errorCode, ErrorCode.CANCELLED)
  assert.ok(!existsSync(`${t.outputPath}.part`) && !existsSync(`${t.outputPath}.part.json`) && !existsSync(t.outputPath))
})

test('4. bir vaqtda 3 tadan ko‘p faol bo‘lmaydi, qolgani navbatda', async () => {
  // bir host uchun chegara (standart 2) bu yerda o‘chirilgan: global chegara tekshiriladi
  const { q } = makeQueue({ maxPerHost: 99 })
  const ids = Array.from({ length: 5 }, () => q.add(req('/pattern/data.bin?delay=15&size=1500000')).id)
  let max = 0, sawQueued = false
  await until(() => {
    const st = ids.map((id) => q.get(id).status)
    max = Math.max(max, st.filter((s) => s === 'active').length)
    sawQueued ||= st.includes('queued')
    return st.every((s) => s === 'done')
  }, 60000)
  assert.equal(max, 3)
  assert.ok(sawQueued)
})

test('5. 403 → HTTP_403; refreshContext 2 martagacha urinadi', async () => {
  let calls = 0
  const { q } = makeQueue({ refreshContext: async () => { calls++; return null } })
  const t = q.add(req('/pattern-secure/data.bin'))
  await until(() => q.get(t.id).status === 'failed')
  assert.equal(q.get(t.id).errorCode, ErrorCode.HTTP_403)
  assert.equal(calls, 1, 'kontekst topilmasa darrov xato')

  let calls2 = 0
  const { q: q2 } = makeQueue({
    refreshContext: async () => {
      calls2++
      return calls2 < 2 ? { url: `${M}/pattern-secure/data.bin`, headers: {} } : { url: `${M}/pattern-secure/data.bin`, headers: { cookie: 'sid=oqim123' } }
    }
  })
  const t2 = q2.add(req('/pattern-secure/data.bin'))
  await until(() => q2.get(t2.id).status === 'done')
  assert.equal(calls2, 2)
  assert.equal(await fileSha(t2.outputPath), expectedSha(SIZE))
})

test('6. ushlangan sarlavhalar aynan qayta yuboriladi', async () => {
  const { q } = makeQueue()
  const from = servers.log.length
  const t = q.add(req('/pattern-secure/data.bin?size=500000', { headers: { cookie: 'sid=oqim123', referer: M + '/x', 'user-agent': 'OqimTest/1', origin: M } }))
  await until(() => q.get(t.id).status === 'done')
  const r = servers.log.slice(from).find((x) => x.url.startsWith('/pattern-secure'))
  assert.equal(r.headers.cookie, 'sid=oqim123')
  assert.equal(r.headers.referer, M + '/x')
  assert.equal(r.headers['user-agent'], 'OqimTest/1')
  assert.equal(r.headers.origin, M)
})

test('7. bo‘sh joy yetmasa DISK_FULL', async () => {
  const { q } = makeQueue()
  const t = q.add(req('/pattern/data.bin', { contentLength: 1e18 }))
  await until(() => q.get(t.id).status === 'failed')
  assert.equal(q.get(t.id).errorCode, ErrorCode.DISK_FULL)
})

test('8. navbat saqlanadi; qayta ochilganda active → paused, keyin davom etadi', async () => {
  const a = makeQueue()
  const t = a.q.add(req('/pattern/data.bin?delay=250'))
  await until(() => a.q.get(t.id).progress > 0.2)
  a.q.pause(t.id)
  await until(() => a.q.get(t.id).status === 'paused')
  a.q.saveNow()
  const raw = JSON.parse(readFileSync(a.file, 'utf8'))
  raw[0].status = 'active' // ilova o'lgan paytdagi holatni taqlid qilamiz
  writeFileSync(a.file, JSON.stringify(raw))
  const b = new DownloadQueue({ ...a.q.deps, file: a.file })
  queues.push(b)
  b.load()
  assert.equal(b.get(t.id).status, 'paused')
  b.resume(t.id)
  await until(() => b.get(t.id).status === 'done')
  assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
})

test('9. tezlik va progress hisoblanadi', async () => {
  const { q } = makeQueue()
  const speeds = []
  q.on('progress', (e) => { if (e.status === 'active' && e.speed > 0) speeds.push(e.speed) })
  const t = q.add(req('/pattern/data.bin?size=3000000&delay=150'))
  await until(() => q.get(t.id).status === 'done')
  assert.ok(speeds.length > 0, 'tezlik hodisalari')
  assert.equal(q.get(t.id).progress, 1)
})

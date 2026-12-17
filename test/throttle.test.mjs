// Sayt cheklovi (429/503/403), host chegarasi va tezlik cheklovi testlari.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { patternBuffer, startServers, throttleStats } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let servers, work, build, DownloadQueue, ErrorCode, T
let M = ''
const queues = []
let speedKB = null

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'oqim-th-'))
  const outDir = (build = join(root, '.test-build', `th-${process.pid}`))
  mkdirSync(outDir, { recursive: true })
  const program = ts.createProgram([join(root, 'src/main/download/queue.ts'), join(root, 'src/main/download/throttle.ts'), join(root, 'src/shared/errors.ts')], {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'),
    skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true
  })
  program.emit()
  const req = createRequire(import.meta.url)
  DownloadQueue = req(join(outDir, 'main/download/queue.js')).DownloadQueue
  T = req(join(outDir, 'main/download/throttle.js'))
  ErrorCode = req(join(outDir, 'shared/errors.js')).ErrorCode
  servers = await startServers()
  M = servers.main
})
after(async () => {
  T.timing.scale = 1
  for (const q of queues) for (const t of q.list()) q.cancel(t.id)
  await sleep(300)
  await servers.stop()
  rmSync(work, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
})

let n = 0
function makeQueue(extra = {}) {
  const dir = join(work, `d${++n}`)
  const q = new DownloadQueue({
    file: join(dir, 'downloads.json'),
    getSettings: () => ({ lang: 'uz', downloadDir: join(dir, 'out'), fileTemplate: '{sarlavha}', speedLimitKBps: speedKB }),
    defaultDir: () => join(dir, 'out'),
    ensureBins: async () => ({ ytdlp: 'x', ffmpeg: 'x', ffprobe: 'x' }),
    finalize: async ({ partPath, finalPath }) => { await rename(partPath, finalPath); return { duration: 1, width: null, height: null } },
    ...extra
  })
  queues.push(q)
  return q
}
const add = (q, path) => q.add({ tabId: 1, source: 'manual', url: `${M}${path}`, headers: {}, kind: 'file', quality: null, title: 't' + n, pageUrl: M + '/' })
async function until(fn, ms = 40000) {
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

// ---------- sof funksiyalar ----------
test('Retry-After: soniyalar va HTTP-date', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(T.parseRetryAfter('5', now), 5000)
  assert.equal(T.parseRetryAfter(' 0 ', now), 0)
  assert.equal(T.parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now), 30000)
  assert.equal(T.parseRetryAfter('Wed, 31 Dec 2025 23:00:00 GMT', now), 0, 'o‘tmishdagi sana')
  assert.equal(T.parseRetryAfter('', now), null)
  assert.equal(T.parseRetryAfter(null, now), null)
  assert.equal(T.parseRetryAfter('abc', now), null)
})

test('backoff: eksponensial, jitter, maks 60 s, Retry-After pol', () => {
  const mid = () => 0.5 // jitter koeffitsienti 1.0
  assert.deepEqual([0, 1, 2, 3].map((a) => T.backoffMs(a, null, mid)), [1000, 2000, 4000, 8000])
  assert.equal(T.backoffMs(20, null, mid), 60000)
  assert.equal(T.backoffMs(0, 10000, mid), 10000)
  assert.equal(T.backoffMs(0, 600000, mid), 60000)
  for (let i = 0; i < 50; i++) { const v = T.backoffMs(2); assert.ok(v >= 3200 && v <= 4800, String(v)) }
})

test('ConnectionGovernor: 16 → 8 → 4 → 2 → 1, so‘ng sekin o‘sadi', () => {
  const g = new T.ConnectionGovernor(16, 3)
  const seen = []
  let t = 1000
  for (let i = 0; i < 5; i++) { g.onThrottle(t); seen.push(g.allowed); t += 2000 }
  assert.deepEqual(seen, [8, 4, 2, 1, 1])
  g.onThrottle(t); g.onThrottle(t + 10) // bir soniya ichida ikki marta kamaymaydi
  for (let i = 0; i < 3; i++) g.onSuccess()
  assert.equal(g.allowed, 2)
})

test('HostGate: host chegarasi va sovutish', () => {
  let now = 1000
  const g = new T.HostGate(2, 60000, () => now)
  assert.ok(g.canStart('a.com', 1))
  assert.ok(!g.canStart('a.com', 2))
  g.coolDown('a.com')
  assert.ok(!g.canStart('a.com', 0))
  assert.ok(g.canStart('b.com', 0))
  now += 59000
  assert.ok(!g.canStart('a.com', 0))
  now += 2000
  assert.ok(g.canStart('a.com', 0))
})

test('RateLimiter: o‘rtacha tezlik chegaradan oshmaydi', async () => {
  const lim = new T.RateLimiter(() => 1_000_000)
  const t0 = Date.now()
  for (let i = 0; i < 10; i++) await lim.take(50_000)
  assert.ok(Date.now() - t0 >= 450, `500 KB / 1 MB/s ≥ 0.45 s: ${Date.now() - t0}`)
  const off = new T.RateLimiter(() => null)
  const t1 = Date.now()
  for (let i = 0; i < 100; i++) await off.take(1e9)
  assert.ok(Date.now() - t1 < 200)
})

// ---------- integratsiya ----------
test('429 + Retry-After: ulanishlar kamayadi, yuklash tugaydi, checksum to‘g‘ri', async () => {
  const SIZE = 6_000_000
  const q = makeQueue()
  const notes = []
  q.on('progress', (e) => { if (e.waitUntil) notes.push(e.waitUntil) })
  const t = add(q, `/throttle/data.bin?key=a&fail=16&status=429&retry=1&size=${SIZE}`)
  await until(() => q.get(t.id).status === 'done')
  assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
  const st = throttleStats.get('a')
  assert.equal(st.rejected, 16)
  assert.ok(st.peak <= 16)
  assert.ok(st.peakAfterReject <= 9, `429 dan keyingi parallel ulanishlar: ${st.peakAfterReject}`)
  assert.ok(notes.length > 0, 'kutish holati (waitUntil) ko‘rsatilgan')
  assert.equal(q.get(t.id).waitUntil ?? null, null, 'tugagach tozalangan')
})

test('503 + Retry-After ham kutib qayta uriniladi', async () => {
  const SIZE = 1_000_000
  const q = makeQueue()
  const t = add(q, `/throttle/data.bin?key=b&fail=3&status=503&retry=1&size=${SIZE}`)
  await until(() => q.get(t.id).status === 'done').catch((e) => { console.log(JSON.stringify(q.get(t.id)), JSON.stringify(throttleStats.get('b'))); throw e })
  assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
  assert.equal(throttleStats.get('b').rejected, 3)
})

test('doimiy 429: urinishlar tugagach HTTP_429', async () => {
  T.timing.scale = 0.01
  try {
    const q = makeQueue()
    const t = add(q, '/throttle/data.bin?key=c&fail=100000&status=429&retry=1&size=1000000')
    await until(() => q.get(t.id).status === 'failed')
    assert.equal(q.get(t.id).errorCode, ErrorCode.HTTP_429)
  } finally { T.timing.scale = 1 }
})

test('bir saytdan ko‘pi bilan 2 ta faol vazifa', async () => {
  const q = makeQueue()
  const ids = Array.from({ length: 5 }, () => add(q, '/pattern/data.bin?delay=15&size=1500000').id)
  let max = 0
  await until(() => {
    const st = ids.map((id) => q.get(id).status)
    max = Math.max(max, st.filter((s) => s === 'active').length)
    return st.every((s) => s === 'done')
  }, 60000)
  assert.equal(max, 2)
})

test('tezlik cheklovi: 1 MB/s da 3 MB kamida ~3 s', async () => {
  const SIZE = 3 * 1024 * 1024
  speedKB = 1024
  try {
    const q = makeQueue()
    const t0 = Date.now()
    const t = add(q, `/pattern/data.bin?size=${SIZE}`)
    await until(() => q.get(t.id).status === 'done', 60000)
    const dt = Date.now() - t0
    assert.ok(dt >= 2800, `juda tez: ${dt} ms`)
    assert.ok(dt < 20000, `juda sekin: ${dt} ms`)
    assert.equal(await fileSha(t.outputPath), expectedSha(SIZE))
  } finally { speedKB = null }
})

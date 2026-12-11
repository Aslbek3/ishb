// ffmpeg bloklanishini aniqlash (probeEngine) va yt-dlp native HLS zaxira yuklovchisi testlari.
// Test server portlari OS tomonidan beriladi (listen(0)): boshqa test fayllari bilan to'qnashmaydi.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { patternBuffer, startServers } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
let M = ''
const YTDLP =
  process.env.OQIM_TEST_YTDLP ||
  'C:\\Users\\aslbe\\AppData\\Local\\Temp\\claude\\s\\369845221717\\scratchpad\\bin-dl\\yt-dlp.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let work, probe, job, ErrorCode
before(() => {
  work = mkdtempSync(join(tmpdir(), 'oqim-eng-'))
  const outDir = join(work, 'js')
  const program = ts.createProgram(
    [join(root, 'src/main/bin/probe.ts'), join(root, 'src/main/download/ytdlpJob.ts'), join(root, 'src/shared/errors.ts')],
    {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'),
      skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true
    }
  )
  program.emit()
  const req = createRequire(import.meta.url)
  probe = req(join(outDir, 'main/bin/probe.js'))
  job = req(join(outDir, 'main/download/ytdlpJob.js'))
  ErrorCode = req(join(outDir, 'shared/errors.js')).ErrorCode
})
after(() => rmSync(work, { recursive: true, force: true }))

// ---------- probeEngine ----------

const node = process.execPath
const say = (s) => ['-e', `console.log(${JSON.stringify(s)})`]

test('probe: both ok (stand-ins via argsOverride) + engine.json persisted', async () => {
  const file = join(work, 'ok', 'engine.json')
  const info = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    { file, argsOverride: { ffmpeg: say('ffmpeg version 7.1'), ffprobe: say('ffprobe version 7.1') } }
  )
  assert.equal(info.ffmpeg, 'ok')
  assert.equal(info.ffprobe, 'ok')
  assert.equal(info.remuxEngine, 'ffmpeg')
  assert.equal(info.detail, null)
  assert.deepEqual(probe.readEngineInfo(file), info)
})

test('probe: wrong output or non-zero exit (no block signs) -> corrupted / js', async () => {
  const f1 = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    { file: join(work, 'w1.json'), argsOverride: { ffmpeg: say('hello'), ffprobe: say('ffprobe version 1') } }
  )
  assert.equal(f1.ffmpeg, 'corrupted')
  assert.equal(f1.remuxEngine, 'js')
  const f2 = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    { file: join(work, 'w2.json'), argsOverride: { ffmpeg: ['-e', 'console.log("ffmpeg version 1");process.exit(3)'], ffprobe: say('ffprobe version 1') } }
  )
  assert.equal(f2.ffmpeg, 'corrupted')
  assert.match(f2.detail, /exit 3/)
})

test('probe: nonexistent path -> missing, engine stays ffmpeg', async () => {
  const info = await probe.probeEngine(
    { ffmpeg: join(work, 'nope', 'ffmpeg.exe'), ffprobe: join(work, 'nope', 'ffprobe.exe') },
    { file: join(work, 'miss.json') }
  )
  assert.equal(info.ffmpeg, 'missing')
  assert.equal(info.ffprobe, 'missing')
  assert.equal(info.remuxEngine, 'ffmpeg')
})

test('probe: unexecutable (garbage) file -> corrupted, engine js', async () => {
  const bad = join(work, 'garbage.exe')
  writeFileSync(bad, 'this is not a real executable, just text\n'.repeat(20))
  const info = await probe.probeEngine({ ffmpeg: bad, ffprobe: node }, {
    file: join(work, 'bad.json'),
    argsOverride: { ffprobe: say('ffprobe version 1') }
  })
  assert.equal(info.ffmpeg, 'corrupted')
  assert.equal(info.ffprobe, 'ok')
  assert.equal(info.remuxEngine, 'js')
  assert.ok(info.detail && info.detail.length > 0)
})

const exit = (code, msg = '') => ['-e', `${msg ? 'console.error(' + JSON.stringify(msg) + ');' : ''}process.exit(${code})`]

test('probe: blocked signs (exit codes 216 / -2147023892 / 3221225588, or policy text) -> blocked', async () => {
  const cases = [exit(216), exit(-2147023892), exit(3221225588), exit(1, 'This program is blocked by policy'), exit(1, 'An Application Control policy has blocked this file')]
  for (const [i, args] of cases.entries()) {
    const info = await probe.probeEngine({ ffmpeg: node, ffprobe: node }, { file: join(work, `b${i}.json`), argsOverride: { ffmpeg: args, ffprobe: say('ffprobe version 1') } })
    assert.equal(info.ffmpeg, 'blocked', `case ${i}: ${info.detail}`)
    assert.equal(info.remuxEngine, 'js')
  }
})

test('probe: corrupted signs (0xC0000135, 0xC000007B, no version text) -> corrupted', async () => {
  for (const [i, args] of [exit(3221225781), exit(3221225659), say('garbage')].entries()) {
    const info = await probe.probeEngine({ ffmpeg: node, ffprobe: node }, { file: join(work, `c${i}.json`), argsOverride: { ffmpeg: args, ffprobe: say('ffprobe version 1') } })
    assert.equal(info.ffmpeg, 'corrupted', `case ${i}: ${info.detail}`)
    assert.equal(info.remuxEngine, 'js')
  }
})

test('probe: classifyProbe pure rules', () => {
  const c = (code, out = '', err = '') => probe.classifyProbe({ code, out, err, marker: 'ffmpeg' }).state
  assert.equal(c(0, 'ffmpeg version 7'), 'ok')
  assert.equal(c(216), 'blocked')
  assert.equal(c(-2147023892), 'blocked')
  assert.equal(c(3221225588), 'blocked')
  assert.equal(c(3221225781), 'corrupted')
  assert.equal(c(3221225659), 'corrupted')
  assert.equal(c(1, '', 'Blocked by policy'), 'blocked')
  assert.equal(c(0, 'something else'), 'corrupted')
  assert.equal(c(1, 'ffmpeg version 7'), 'corrupted')
})

test('probe: corrupted -> repaired once; ok after re-download', async () => {
  let repaired = 0
  const info = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    {
      file: join(work, 'r1.json'),
      argsOverride: { ffmpeg: () => (repaired ? say('ffmpeg version 7') : say('garbage')), ffprobe: say('ffprobe version 7') },
      repair: async () => { repaired++ }
    }
  )
  assert.equal(repaired, 1)
  assert.equal(info.ffmpeg, 'ok')
  assert.equal(info.remuxEngine, 'ffmpeg')
})

test('probe: still corrupted after the single re-download -> blocked, js, no second re-download', async () => {
  let repaired = 0
  const info = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    { file: join(work, 'r2.json'), argsOverride: { ffmpeg: say('garbage'), ffprobe: say('ffprobe version 7') }, repair: async () => { repaired++ } }
  )
  assert.equal(repaired, 1)
  assert.equal(info.ffmpeg, 'blocked')
  assert.match(info.detail, /after re-download/)
  assert.equal(info.remuxEngine, 'js')
  assert.equal(probe.readEngineInfo(join(work, 'r2.json')).ffmpeg, 'blocked')
})

test('probe: blocked is never re-downloaded', async () => {
  let repaired = 0
  const info = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    { file: join(work, 'r3.json'), argsOverride: { ffmpeg: exit(216), ffprobe: say('ffprobe version 7') }, repair: async () => { repaired++ } }
  )
  assert.equal(repaired, 0)
  assert.equal(info.ffmpeg, 'blocked')
})

test('probe: timeout -> blocked', async () => {
  const t0 = Date.now()
  const info = await probe.probeEngine(
    { ffmpeg: node, ffprobe: node },
    {
      file: join(work, 'to.json'),
      timeoutMs: 400,
      argsOverride: { ffmpeg: ['-e', 'setTimeout(()=>{},60000)'], ffprobe: say('ffprobe version 1') }
    }
  )
  assert.ok(Date.now() - t0 < 5000)
  assert.equal(info.ffmpeg, 'blocked')
  assert.equal(info.remuxEngine, 'js')
  assert.match(info.detail, /did not respond/)
})

test('probe: OQIM_SIMULATE_BLOCKED=1 blocks existing binaries only', async () => {
  process.env.OQIM_SIMULATE_BLOCKED = '1'
  try {
    const info = await probe.probeEngine({ ffmpeg: node, ffprobe: join(work, 'nope.exe') }, { file: join(work, 'sim.json') })
    assert.equal(info.ffmpeg, 'blocked')
    assert.equal(info.detail, 'simulated block')
    assert.equal(info.ffprobe, 'missing')
    assert.equal(info.remuxEngine, 'js')
  } finally {
    delete process.env.OQIM_SIMULATE_BLOCKED
  }
})

test('probe: readEngineInfo null for absent/corrupt; OQIM_ENGINE_FILE override', async () => {
  assert.equal(probe.readEngineInfo(join(work, 'absent.json')), null)
  const c = join(work, 'corrupt.json')
  writeFileSync(c, '{not json')
  assert.equal(probe.readEngineInfo(c), null)
  writeFileSync(c, JSON.stringify({ remuxEngine: 'x' }))
  assert.equal(probe.readEngineInfo(c), null)
  process.env.OQIM_ENGINE_FILE = join(work, 'envfile.json')
  try {
    assert.equal(probe.engineFile(), join(work, 'envfile.json'))
    const info = await probe.probeEngine({ ffmpeg: join(work, 'x1'), ffprobe: join(work, 'x2') })
    assert.deepEqual(probe.readEngineInfo(), info)
  } finally {
    delete process.env.OQIM_ENGINE_FILE
  }
})

// ---------- yt-dlp native ----------

const haveYtdlp = existsSync(YTDLP)
const ytTest = (name, fn) => test(name, { skip: haveYtdlp ? false : 'yt-dlp.exe not available' }, fn)

function ytProcs() {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq yt-dlp.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    return out.split(/\r?\n/).filter((l) => l.toLowerCase().includes('yt-dlp.exe')).length
  } catch {
    return 0
  }
}

function mkTask(over = {}) {
  return {
    id: 't1', tabId: 1, source: 'net', url: `${M}/ytdlp/index.m3u8`,
    headers: { Cookie: 'sid=oqim123', 'User-Agent': 'OqimTestUA/1.0', Referer: `${M}/page-hls.html`, 'X-Oqim-Test': 'custom-1', Range: 'bytes=0-', Host: 'evil' },
    kind: 'hls', quality: null, title: 't', pageUrl: M, contentLength: null, outputPath: '', status: 'active',
    progress: null, bytesDone: 0, totalBytes: null, speed: 0, errorCode: null, errorDetail: null, warnings: [],
    createdAt: 0, updatedAt: 0, ...over
  }
}

ytTest('ytdlp native: downloads HLS, sends cookie/UA/referer/custom header, deletes cookie file, reports progress', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-ok')
    const tmp = join(work, 'yt-ok-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const outBase = join(dir, 'video')
    const prog = []
    const res = await job.runYtdlpNative({
      task: mkTask(), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' }, outBase,
      signal: new AbortController().signal, tmpDir: tmp, onProgress: (p) => prog.push(p)
    })
    assert.equal(res.ext, 'ts')
    assert.equal(res.file, `${outBase}.ts`)
    const expected = Buffer.concat([0, 1, 2, 3].map((i) => patternBuffer(i * 40000, i * 40000 + 39999)))
    assert.equal(statSync(res.file).size, 160000)
    assert.ok(readFileSync(res.file).equals(expected))
    assert.deepEqual(readdirSync(dir), ['video.ts'])
    assert.deepEqual(readdirSync(tmp), [], 'cookie file must be deleted')
    assert.ok(prog.length > 0, 'progress fired')
    const lastP = prog[prog.length - 1]
    assert.equal(lastP.bytesDone, 160000)
    assert.ok(prog.every((p) => p.progress === null || (p.progress >= 0 && p.progress <= 1)))
    const reqs = servers.log.filter((l) => l.url.startsWith('/ytdlp/'))
    assert.ok(reqs.length >= 5)
    for (const r of reqs) {
      assert.equal(r.headers.cookie, 'sid=oqim123')
      assert.equal(r.headers['user-agent'], 'OqimTestUA/1.0')
      assert.equal(r.headers.referer, `${M}/page-hls.html`)
      assert.equal(r.headers['x-oqim-test'], 'custom-1')
      assert.equal(r.headers.host, new URL(M).host)
    }
  } finally {
    await servers.stop()
  }
})

ytTest('ytdlp native: missing cookie -> TOKEN_EXPIRED, no cookie file left', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-403')
    const tmp = join(work, 'yt-403-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    await assert.rejects(
      job.runYtdlpNative({
        task: mkTask({ headers: { 'User-Agent': 'x' } }), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' },
        outBase: join(dir, 'v'), signal: new AbortController().signal, tmpDir: tmp, onProgress: () => {}
      }),
      (e) => e.name === 'OqimError' && e.code === ErrorCode.TOKEN_EXPIRED
    )
    assert.deepEqual(readdirSync(tmp), [])
  } finally {
    await servers.stop()
  }
})

ytTest('ytdlp native: abort kills process tree, throws AbortError, removes partials + cookie file', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-abort')
    const tmp = join(work, 'yt-abort-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const before = ytProcs()
    const ac = new AbortController()
    const p = job.runYtdlpNative({
      task: mkTask({ url: `${M}/ytdlp/index.m3u8?delay=4000` }), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' },
      outBase: join(dir, 'v'), signal: ac.signal, tmpDir: tmp, onProgress: () => {}
    })
    // yt-dlp ishga tushib so'rov yuborguncha kutamiz
    for (let i = 0; i < 100 && !servers.log.some((l) => l.url.startsWith('/ytdlp/seg')); i++) await sleep(100)
    assert.ok(ytProcs() > before, 'yt-dlp is running')
    ac.abort()
    await assert.rejects(p, (e) => e.name === 'AbortError')
    for (let i = 0; i < 50 && ytProcs() > before; i++) await sleep(100)
    assert.equal(ytProcs(), before, 'no leftover yt-dlp process')
    assert.deepEqual(readdirSync(tmp), [])
    assert.deepEqual(readdirSync(dir), [])
  } finally {
    await servers.stop()
  }
})

test('ytdlp native: blocked/missing binary -> SITE_UNSUPPORTED "yt-dlp blocked"', async () => {
  const bad = join(work, 'bad-ytdlp.exe')
  writeFileSync(bad, 'not an exe')
  await assert.rejects(
    job.runYtdlpNative({
      task: mkTask({ headers: {} }), bins: { ytdlp: bad, ffmpeg: 'x', ffprobe: 'x' },
      outBase: join(work, 'zz'), signal: new AbortController().signal, tmpDir: work, onProgress: () => {}
    }),
    (e) => e.code === ErrorCode.SITE_UNSUPPORTED && /yt-dlp blocked/.test(e.message)
  )
})

test('netscapeCookies format', () => {
  const t = job.netscapeCookies('a=1; b=2', 'https://example.com/x')
  const lines = t.trim().split('\n')
  assert.equal(lines[0], '# Netscape HTTP Cookie File')
  assert.equal(lines.length, 3)
  const f = lines[1].split('\t')
  assert.equal(f.length, 7)
  assert.deepEqual([f[0], f[1], f[2], f[3], f[5], f[6]], ['example.com', 'FALSE', '/', 'TRUE', 'a', '1'])
})

// ---------- yt-dlp native: pauza / davom ettirish (.part saqlanadi) ----------

const slow = (n, delay) => mkTask({ url: `${M}/ytdlp/index.m3u8?n=${n}&delay=${delay}` })
const expectedN = (n) => Buffer.concat(Array.from({ length: n }, (_, i) => patternBuffer((i % 4) * 40000, (i % 4) * 40000 + 39999)))

async function pauseAfter(outBase, task, bytes, tmp) {
  const ac = new AbortController()
  const prog = []
  const p = job.runYtdlpNative({
    task, bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' }, outBase, signal: ac.signal, tmpDir: tmp,
    cleanupOnAbort: false, onProgress: (x) => { prog.push(x); if (x.bytesDone >= bytes) ac.abort() }
  })
  await assert.rejects(p, (e) => e.name === 'AbortError')
  return prog
}

ytTest('ytdlp native: pause keeps .part, resume continues (no restart, no progress drop)', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-resume')
    const tmp = join(work, 'yt-resume-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const outBase = join(dir, 'v')
    const p1 = await pauseAfter(outBase, slow(12, 1200), 80000, tmp)
    const names = readdirSync(dir)
    console.log('after pause:', names, 'progress events:', p1.length)
    assert.ok(names.some((n) => n.endsWith('.part')), `.part must be kept: ${names}`)
    const partSize = names.filter((n) => n.endsWith('.part')).reduce((a, n) => a + statSync(join(dir, n)).size, 0)
    assert.ok(partSize > 0)
    const fragBefore = servers.log.filter((l) => l.url.startsWith('/ytdlp/seg')).length
    const prog = []
    const res = await job.runYtdlpNative({
      task: slow(12, 1200), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' }, outBase,
      signal: new AbortController().signal, tmpDir: tmp, onProgress: (x) => prog.push(x)
    })
    console.log('resume: first progress', prog[0], 'fragments before/after', fragBefore, servers.log.filter((l) => l.url.startsWith('/ytdlp/seg')).length, 'scratch', res.resumedFromScratch)
    assert.equal(res.resumedFromScratch, false)
    assert.ok(readFileSync(res.file).equals(expectedN(12)))
    assert.ok(prog[0].bytesDone >= partSize, 'progress starts at the .part size, not 0')
    for (let i = 1; i < prog.length; i++) assert.ok(prog[i].bytesDone >= prog[i - 1].bytesDone, 'progress never drops')
    assert.deepEqual(readdirSync(dir).filter((n) => !n.endsWith('.ts')), [])
  } finally {
    await servers.stop()
  }
})

ytTest('ytdlp native: HLS .part without .ytdl (cannot resume) -> .part dropped, restarts, resumedFromScratch=true, output NOT corrupted', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-scratch')
    const tmp = join(work, 'yt-scratch-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const outBase = join(dir, 'v')
    await pauseAfter(outBase, slow(12, 1200), 80000, tmp)
    rmSync(join(dir, 'v.ts.ytdl'), { force: true })
    assert.ok(readdirSync(dir).some((n) => n.endsWith('.part')))
    const prog = []
    const res = await job.runYtdlpNative({
      task: slow(12, 1200), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' }, outBase,
      signal: new AbortController().signal, tmpDir: tmp, onProgress: (x) => prog.push(x)
    })
    assert.equal(res.resumedFromScratch, true)
    assert.ok(readFileSync(res.file).equals(expectedN(12)))
    assert.deepEqual(readdirSync(dir).filter((n) => !n.endsWith('.ts')), [], 'no stale .part/.ytdl left')
  } finally {
    await servers.stop()
  }
})

ytTest('ytdlp native: cancel (cleanupOnAbort true) removes .part and .ytdl', async () => {
  const servers = await startServers()
  M = servers.main
  try {
    const dir = join(work, 'yt-cancel')
    const tmp = join(work, 'yt-cancel-tmp')
    mkdirSync(dir, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const ac = new AbortController()
    const p = job.runYtdlpNative({
      task: slow(12, 1200), bins: { ytdlp: YTDLP, ffmpeg: 'x', ffprobe: 'x' }, outBase: join(dir, 'v'),
      signal: ac.signal, tmpDir: tmp, onProgress: (x) => { if (x.bytesDone >= 80000) ac.abort() }
    })
    await assert.rejects(p, (e) => e.name === 'AbortError')
    assert.deepEqual(readdirSync(dir), [])
  } finally {
    await servers.stop()
  }
})

// E2E: ffmpeg HAQIQATAN bloklangan (Application Control), yt-dlp ishlaydi → zaxira rejim.
// node test/e2e-fallback.mjs  (avval `npm run build`). OQIM_TEST_BINDIR — yt-dlp.exe + bloklangan ffmpeg/ffprobe turgan papka.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { startServers } from './server.mjs'
import { cdpEval, ctx, testSettings, writeSimulatedEngine, dumpArtifacts, makeWaitForState, maybeRepeat, recordStep, startWatchdog, stopWithin } from './helpers.mjs'

maybeRepeat(fileURLToPath(import.meta.url))
startWatchdog(12 * 60_000, 'e2e-fallback')

const root = resolve(fileURLToPath(import.meta.url), '../..')
// test:repeat build'ning nusxasidan ishlaydi (OQIM_APP_DIR); yurgizish paytida qayta build natijani buzmaydi
const appDir = process.env.OQIM_APP_DIR || root
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const BIN = process.env.OQIM_TEST_BINDIR || 'C:/Users/aslbe/AppData/Local/Temp/claude/s/369845221717/scratchpad/bin'
const CDP = 9335
let M = '' // startServers() dan keyin to'ldiriladi (port OS tomonidan beriladi)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(BIN, 'yt-dlp.exe'))) { console.log('SKIP: yt-dlp.exe topilmadi:', BIN); process.exit(0) }

const evalAt = (wsUrl, expression) => cdpEval(wsUrl, expression)
const chrome = async (expr) => {
  const t = (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).find((x) => x.url.includes('page=chrome'))
  return evalAt(t.webSocketDebuggerUrl, expr)
}
async function waitFor(fn, ms = 60000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await sleep(300) }
  throw new Error('timeout; last=' + (last instanceof Error ? last.message : JSON.stringify(last)))
}

const servers = await startServers()
M = servers.main
const userData = mkdtempSync(join(tmpdir(), 'oqim-e2efb-'))
const out = join(userData, 'out')
mkdirSync(out, { recursive: true })
writeFileSync(join(userData, 'settings.json'), testSettings({ downloadDir: out }))
writeSimulatedEngine(userData)
const app = spawn(electron, [appDir, `--remote-debugging-port=${CDP}`, `--user-data-dir=${userData}`], {
  env: { ...process.env, OQIM_BIN_DIR: BIN, OQIM_TEST: '1' },
  stdio: 'ignore'
})
let failed = 0
const results = []
ctx.dir = out
ctx.validate = async (p) => { const b = readFileSync(p); return { size: b.length, ftyp: b.subarray(4, 8).toString('latin1'), tsSync: b[0] === 0x47 } }
async function test(name, fn) {
  ctx.task = null
  try { await fn(); recordStep(name); results.push(`PASS  ${name}`) } catch (e) {
    recordStep(name, e)
    failed++
    const art = await dumpArtifacts(name, { error: e.message }).catch(() => '(artefakt yozilmadi)')
    results.push(`FAIL  ${name}  (qadam №${ctx.steps.failed?.n}; o‘tganlar: ${ctx.steps.passed.map((p) => p.n).join(',') || '—'})\n      ${e.message}\n      artefakt: ${art}`)
  }
}
const add = (path, title) => chrome(`window.oqim.downloadAdd(${JSON.stringify({ tabId: 1, source: 'net', url: M + path, headers: { cookie: 'sid=oqim123' }, kind: 'hls', quality: null, title, pageUrl: M + '/' })}).then(t => t.id)`)
const task = (id) => chrome(`window.oqim.downloadList().then(l => l.find(t => t.id === ${JSON.stringify(id)}))`)
// Vaqtga emas, HOLATGA ishonamiz. Birinchi yt-dlp ishga tushishi (sovuq start, antivirus skaneri) uzoq davom etishi mumkin
const waitForState = makeWaitForState(task)
const finished = (id) => waitForState(id, ['done', 'failed', 'cancelled'], 180000)

try {
  await waitFor(async () => (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).some((t) => t.url.includes('page=chrome')), 30000)

  // OS holatiga tayanmaydi: engineMode=js majburlangan (haqiqiy blokni aniqlash — test/e2e-probe.mjs)
  await test('1. engineMode=js majburlangan → remuxEngine=js, engine.json bloklangan deb o‘qiladi', async () => {
    assert.equal(await waitFor(() => chrome('window.oqim.getEngineMode()'), 40000), 'js')
    const info = await waitFor(() => chrome('window.oqim.engineInfo()'), 40000)
    assert.equal(info.remuxEngine, 'js', JSON.stringify(info))
    assert.equal(info.ffmpeg, 'blocked')
    assert.ok(info.detail)
    const file = join(userData, 'engine.json')
    assert.ok(existsSync(file), 'engine.json yo‘q')
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).remuxEngine, 'js')
  })

  await test('2. HLS (H.264+AAC) zaxira yo‘l bilan haqiqiy mp4 bo‘ladi', async () => {
    const id = await add('/tsreal/h264/index.m3u8', 'h264klip')
    const t = await finished(id)
    assert.equal(t.status, 'done', `${t.errorCode} ${t.errorDetail}`)
    assert.ok(t.outputPath.endsWith('.mp4'), t.outputPath)
    assert.ok(t.warnings.includes('REMUX_JS_FALLBACK'))
    const head = readFileSync(t.outputPath).subarray(4, 8).toString('latin1')
    assert.equal(head, 'ftyp')
  })

  await test('3. HLS (HEVC) .ts bo‘lib qoladi, UNSUPPORTED_CODEC', async () => {
    const id = await add('/tsreal/hevc/index.m3u8', 'hevcklip')
    const t = await finished(id)
    assert.equal(t.status, 'done', `${t.errorCode} ${t.errorDetail}`)
    assert.ok(t.outputPath.endsWith('.ts'), t.outputPath)
    assert.ok(t.warnings.includes('UNSUPPORTED_CODEC'))
    assert.equal(readFileSync(t.outputPath)[0], 0x47)
  })

  await test('4. UI: yuklashlar tabida banner va "Telegram uchun mp4 emas" belgisi', async () => {
    await chrome(`document.querySelector('[data-testid=open-downloads]').click()`)
    const text = await waitFor(async () => {
      const t = (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).find((x) => x.url.includes('page=downloads'))
      if (!t) return false
      const s = await evalAt(t.webSocketDebuggerUrl, 'document.body.innerText')
      return s.includes('zaxira') && s.includes('Telegram') && s
    }, 15000)
    assert.ok(/ffmpeg ishlamaydi.*HEVC videolar mp4 bo‘lmaydi/is.test(text), text.slice(0, 300))
  })

  await test('5. buzilgan HLS → BAD_OUTPUT', async () => {
    const id = await add('/tsreal/broken/index.m3u8', 'buzuq')
    const t = await finished(id)
    assert.equal(t.status, 'failed')
    assert.equal(t.errorCode, 'BAD_OUTPUT', t.errorDetail)
  })

  await test('6. oxirida rejim tiklanadi (auto) va sozlamada saqlanadi', async () => {
    assert.equal(await chrome("window.oqim.setEngineMode('auto')"), 'auto')
    assert.equal(await chrome('window.oqim.getEngineMode()'), 'auto')
    const saved = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
    assert.equal(saved.engineMode, 'auto')
  })
} finally {
  console.log('\n' + results.join('\n'))
  console.log(failed ? `\n${failed} ta test yiqildi` : '\nhammasi o‘tdi')
  app.kill()
  await stopWithin(servers.stop())
  await sleep(800)
  try { rmSync(userData, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(failed ? 1 : 0)
}

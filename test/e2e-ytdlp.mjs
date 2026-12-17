// E2E: yt-dlp zaxirasi (ushlanmagan sahifa). node test/e2e-ytdlp.mjs  (avval `npm run build`).
// Haqiqiy ilova + haqiqiy yt-dlp.exe + mahalliy test serveri (og:video sahifalar). OQIM_TEST_BINDIR — yt-dlp.exe turgan papka.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { startServers } from './server.mjs'
import { cdpEval, startWatchdog, stopWithin } from './helpers.mjs'

startWatchdog(15 * 60_000, 'e2e-ytdlp')

const root = resolve(fileURLToPath(import.meta.url), '../..')
const appDir = process.env.OQIM_APP_DIR || root
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const BIN = process.env.OQIM_TEST_BINDIR || join(root, '.test-bin')
const CDP = 9338
const INSPECT = 9339
let M = ''
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(BIN, 'yt-dlp.exe'))) { console.log('SKIP: yt-dlp.exe topilmadi:', BIN); process.exit(0) }

const targets = async () => (await fetch(`http://127.0.0.1:${CDP}/json`)).json()
const find = async (pred) => (await targets()).find((t) => t.type === 'page' && pred(t.url))
const at = async (pred, expr) => {
  const t = await find(pred)
  if (!t) throw new Error('target yo‘q')
  return cdpEval(t.webSocketDebuggerUrl, expr)
}
const isPage = (p) => (u) => u.includes(`page=${p}`)
const chrome = (expr) => at(isPage('chrome'), expr)
const modal = (expr) => at(isPage('modal'), expr)
const mainEval = async (expr) => cdpEval((await (await fetch(`http://127.0.0.1:${INSPECT}/json`)).json())[0].webSocketDebuggerUrl, expr)
const ui = async () => JSON.parse(await mainEval('JSON.stringify(__ui())'))
async function waitFor(fn, ms = 60000, what = '') {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await sleep(250) }
  throw new Error(`timeout ${what}; last=${last instanceof Error ? last.message : JSON.stringify(last)}`)
}
const click = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true })()`
const text = 'document.body.innerText'
const phase = () => modal(`document.querySelector('[data-testid=ytdlp-dialog]')?.dataset.phase || ''`)
const tasks = () => chrome('window.oqim.downloadList()')
const mainTasks = async () => JSON.parse(await mainEval('JSON.stringify(__queueList())'))
const go = async (url) => { await chrome(`window.oqim.navigate(${JSON.stringify(url)})`) }
const closeModal = async () => {
  await chrome('window.oqim.modalClose()').catch(() => undefined)
  await waitFor(async () => !(await ui()).modalShown, 10000, 'oyna yopilishi')
}
// toolbar tugmasi olib tashlangan: oyna taklif tugmasi, o'ng tugma menyusi yoki xato oynasidan ochiladi; testlarda main'dagi tayyor yo'l
const openViaToolbar = async (force = false) => {
  await mainEval(`__ytdlpOpen(${force})`)
  await waitFor(async () => (await ui()).modalShown, 10000, 'oyna ochilishi')
}

const servers = await startServers()
M = servers.main
const userData = mkdtempSync(join(tmpdir(), 'oqim-yt-e2e-'))
const out = join(userData, 'out')
mkdirSync(out, { recursive: true })
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ lang: 'uz', downloadDir: out, fileTemplate: '{sarlavha}', firstRunAck: true }))
const app = spawn(electron, [appDir, `--remote-debugging-port=${CDP}`, `--inspect=${INSPECT}`, `--user-data-dir=${userData}`], {
  env: { ...process.env, OQIM_BIN_DIR: BIN, OQIM_E2E: '1', OQIM_TEST: '1' },
  stdio: 'ignore'
})
let failed = 0
const results = []
async function test(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`) } catch (e) { failed++; results.push(`FAIL  ${name}\n      ${e.message}`) }
}
const tmpCookies = () => (existsSync(join(userData, 'tmp')) ? readdirSync(join(userData, 'tmp')).filter((n) => /^cookies-/.test(n)) : [])

async function download(pageUrl, title) {
  await go(pageUrl)
  await waitFor(async () => (await chrome('window.oqim.getState()')).tabs.some((t) => t.url === pageUrl && !t.loading), 30000, 'sahifa yuklanishi')
  await openViaToolbar()
  await waitFor(async () => (await phase()) === 'ready', 90000, 'formatlar ro‘yxati')
  assert.ok(await modal(click('[data-testid=ytdlp-go]')))
  await waitFor(async () => !(await ui()).modalShown, 10000, 'oyna yopilishi')
  const t = await waitFor(async () => (await tasks()).find((x) => x.pageUrl === pageUrl && ['done', 'failed'].includes(x.status)), 120000, title)
  return t
}

try {
  await waitFor(async () => (await find(isPage('chrome'))) && (await mainEval('typeof __ui')) === 'function', 40000, 'ishga tushish')

  await test('1. 8 soniya hech narsa ushlanmasa overlay "Sayt orqali urinish" ni taklif qiladi; bosilsa format oynasi ochiladi', async () => {
    await go(`${M}/og-page.html`)
    // 8 soniyadan oldin tugma yo‘q
    await sleep(2000)
    const early = await at((u) => u.startsWith(M) && u.includes('og-page'), `(() => { const o = document[Symbol.for('oqim.overlay')]; return !!(o && o.host.style.display !== 'none' && o.wrap.querySelector('.sug')) })()`)
    assert.equal(early, false, 'tugma juda erta chiqdi')
    await waitFor(
      () => at((u) => u.startsWith(M) && u.includes('og-page'), `(() => { const o = document[Symbol.for('oqim.overlay')]; const b = o && o.wrap.querySelector('.sug'); return b ? b.textContent : false })()`),
      25000,
      'taklif tugmasi'
    ).then((label) => assert.equal(label, 'Sayt orqali urinish'))
    assert.ok(await at((u) => u.startsWith(M) && u.includes('og-page'), `(() => { document[Symbol.for('oqim.overlay')].wrap.querySelector('.sug').click(); return true })()`))
    await waitFor(async () => (await ui()).modalShown && (await modal(text)).includes('Sayt orqali yuklash'), 10000, 'oyna')
    await waitFor(async () => (await phase()) === 'ready', 90000, 'formatlar')
    const t = await modal(text)
    assert.ok(/Eng yaxshi mp4/i.test(t), t)
    assert.ok((await modal(`document.querySelectorAll('[data-testid=ytdlp-format]').length`)) >= 1, 'format qatorlari')
    await closeModal()
  })

  await test('2. qo‘lda ochish → format oynasi (yuklanmoqda → tayyor); Bekor yopadi', async () => {
    await openViaToolbar()
    await waitFor(async () => ['loading', 'ready'].includes(await phase()), 10000, 'oyna')
    await waitFor(async () => (await phase()) === 'ready', 90000, 'formatlar')
    await closeModal()
  })

  await test('3. yuklash: vazifa tugaydi, fayl bor, cookie fayli qolmaydi, renderer sarlavha/cookie ko‘rmaydi', async () => {
    const t = await download(`${M}/og-page.html`, 'yuklash')
    assert.equal(t.status, 'done', JSON.stringify([t.errorCode, t.errorDetail]))
    assert.ok(existsSync(t.outputPath) && statSync(t.outputPath).size > 1000, t.outputPath)
    assert.equal(t.kind, 'page')
    assert.deepEqual(t.headers, {}, 'renderer sarlavhalarni ko‘rmasligi kerak')
    const main = (await mainTasks()).find((x) => x.id === t.id)
    assert.equal(main.headers.Referer, `${M}/og-page.html`)
    assert.equal(main.headers.Origin, M)
    assert.ok(!Object.keys(main.headers).some((k) => k.toLowerCase() === 'cookie'), 'cookie sarlavha sifatida saqlanmaydi')
    assert.deepEqual(tmpCookies(), [], 'cookie fayli o‘chirilgan')
  })

  await test('4. HttpOnly sessiya cookie‘si yt-dlp ga uzatiladi (cookie talab qiladigan video yuklanadi)', async () => {
    const t = await download(`${M}/og-secure.html`, 'cookie')
    assert.equal(t.status, 'done', JSON.stringify([t.errorCode, t.errorDetail]))
    assert.ok(statSync(t.outputPath).size > 1000)
    assert.deepEqual(tmpCookies(), [])
  })

  await test('5. Referer uzatiladi (referer talab qiladigan video yuklanadi)', async () => {
    const t = await download(`${M}/og-ref.html`, 'referer')
    assert.equal(t.status, 'done', JSON.stringify([t.errorCode, t.errorDetail]))
  })

  await test('6. video yo‘q sahifa: avval NO_VIDEO (yt-dlp ishlamaydi), "Baribir urinish" bilan SITE_UNSUPPORTED', async () => {
    await go(`${M}/nothing.html`)
    await waitFor(async () => (await chrome('window.oqim.getState()')).tabs.some((t) => t.url === `${M}/nothing.html` && !t.loading), 30000, 'sahifa')
    // video belgisi yo'q sahifada 8 soniyadan keyin ham pastdagi taklif tugmasi chiqmaydi
    await sleep(11000)
    const sug = await at((u) => u.startsWith(M) && u.includes('nothing'), `(() => { const o = document[Symbol.for('oqim.overlay')]; return !!(o && o.host.style.display !== 'none' && o.wrap.querySelector('.sug')) })()`)
    assert.equal(sug, false, 'video yo‘q sahifada taklif chiqmasligi kerak')
    await openViaToolbar()
    await waitFor(async () => (await phase()) === 'error', 20000, 'NO_VIDEO holati')
    assert.equal(await modal(`document.querySelector('[data-testid=ytdlp-dialog]').dataset.code`), 'NO_VIDEO')
    assert.ok((await modal(text)).includes('Bu sahifada video topilmadi'))
    assert.ok(await modal(click('[data-testid=ytdlp-force]')))
    await waitFor(async () => (await phase()) === 'loading' || (await phase()) === 'error', 10000, 'qayta urinish')
    await waitFor(async () => (await phase()) === 'error' && (await modal(`document.querySelector('[data-testid=ytdlp-dialog]').dataset.code`)) !== 'NO_VIDEO', 90000, 'xato holati')
    assert.equal(await modal(`document.querySelector('[data-testid=ytdlp-dialog]').dataset.code`), 'SITE_UNSUPPORTED')
    assert.ok((await modal(text)).includes('Bu sayt qo‘llab-quvvatlanmaydi'))
    await closeModal()
  })

  await test('7. 403 sahifa: LOGIN_REQUIRED, "Saytni ochish" yangi tab ochadi', async () => {
    await go(`${M}/forbidden-page.html`)
    await waitFor(async () => (await chrome('window.oqim.getState()')).tabs.some((t) => t.url === `${M}/forbidden-page.html` && !t.loading), 30000, 'sahifa')
    await openViaToolbar(true)
    await waitFor(async () => (await phase()) === 'error', 90000, 'xato holati')
    assert.equal(await modal(`document.querySelector('[data-testid=ytdlp-dialog]').dataset.code`), 'LOGIN_REQUIRED')
    assert.ok((await modal(text)).includes('Saytga kirib, keyin qayta urinib ko‘ring'))
    const before = (await chrome('window.oqim.getState()')).tabs.length
    assert.ok(await modal(click('[data-testid=ytdlp-open-site]')))
    await waitFor(async () => (await chrome('window.oqim.getState()')).tabs.length === before + 1, 10000, 'yangi tab')
    await waitFor(async () => !(await ui()).modalShown, 10000, 'oyna yopilishi')
  })

  await test('8. ichki sahifada (oqim://downloads) yt-dlp oynasi ochilmaydi', async () => {
    await chrome(`window.oqim.openInternal('downloads')`)
    await waitFor(() => find(isPage('downloads')), 10000, 'tab')
    await mainEval('__ytdlpOpen(false)')
    await sleep(1200)
    assert.equal((await ui()).modalShown, false)
  })
} catch (e) {
  failed++
  results.push(`FATAL ${e.message}`)
} finally {
  console.log('\n' + results.join('\n'))
  console.log(failed ? `\n${failed} ta test yiqildi` : '\nhammasi o‘tdi')
  try { app.kill() } catch { /* ignore */ }
  await stopWithin(servers.stop())
  await sleep(800)
  try { rmSync(userData, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(failed ? 1 : 0)
}

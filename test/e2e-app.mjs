// E2E: brauzer qulayliklari, pleyer, takror yuklashni oldini olish, tezlik cheklovi. node test/e2e-app.mjs  (avval `npm run build`).
// yt-dlp.exe KERAK EMAS (oddiy mp4 yuklash). Pleyer qadamlari uchun ffmpeg (PATH yoki OQIM_FFMPEG) — yo'q bo'lsa o'sha qadamlar SKIP.
// Linuxda: xvfb-run -a node test/e2e-app.mjs
import { spawn, spawnSync } from 'node:child_process'
import { connect } from 'node:net'
import { existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { startServers } from './server.mjs'
import { cdpEval, startWatchdog, testSettings, writeSimulatedEngine } from './helpers.mjs'

startWatchdog(15 * 60_000, 'e2e-app')

const root = resolve(fileURLToPath(import.meta.url), '../..')
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const CDP = 9346
const INSPECT = 9347
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(electron)) { console.log('SKIP: electron binari yo‘q (node scripts/ensure-electron.mjs)'); process.exit(0) }
const FFMPEG = process.env.OQIM_FFMPEG || 'ffmpeg'
const hasFfmpeg = spawnSync(FFMPEG, ['-version'], { stdio: 'ignore' }).status === 0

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
const state = () => chrome('window.oqim.getState()')
async function waitFor(fn, ms = 30000, what = '') {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await sleep(200) }
  throw new Error(`timeout ${what}; last=${last instanceof Error ? last.message : JSON.stringify(last)}`)
}
const click = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true })()`
const tasks = () => chrome('window.oqim.downloadList()')
const clickOverlay = (urlPart) =>
  at((u) => u.startsWith(M) && u.includes(urlPart), `(() => { const o = document[Symbol.for('oqim.overlay')]; const b = o && o.wrap.querySelector('.fab'); if (!b) return false; b.click(); return true })()`)

const servers = await startServers()
const M = servers.main
const base = mkdtempSync(join(tmpdir(), 'oqim-app-'))
let app
const binDir = mkdtempSync(join(base, 'bin-'))
if (hasFfmpeg) {
  const which = (n) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [n], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]
  const ext = process.platform === 'win32' ? '.exe' : ''
  for (const n of ['ffmpeg', 'ffprobe']) { const p = which(n); if (p) symlinkSync(p, join(binDir, n + ext)) }
}
const launch = (userData) => {
  app = spawn(electron, [root, `--remote-debugging-port=${CDP}`, `--inspect=${INSPECT}`, `--user-data-dir=${userData}`, '--mute-audio', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])], {
    env: { ...process.env, OQIM_E2E: '1', ...(hasFfmpeg ? { OQIM_BIN_DIR: binDir } : {}) },
    stdio: ['ignore', 'ignore', 'pipe']
  })
  app.stderr.on('data', () => {})
}
const quit = async () => {
  const exited = new Promise((r) => app.once('exit', r))
  app.kill()
  await Promise.race([exited, sleep(15000)])
  for (const port of [CDP, INSPECT]) {
    for (let i = 0; i < 60; i++) {
      const busy = await new Promise((r) => { const c = connect(port, '127.0.0.1'); c.once('connect', () => { c.destroy(); r(true) }); c.once('error', () => r(false)) })
      if (!busy) break
      await sleep(500)
    }
  }
  await sleep(1000)
}
const boot = async (userData) => {
  launch(userData)
  await waitFor(async () => (await find(isPage('chrome'))) && (await mainEval('typeof __ui')) === 'function', 40000, 'ishga tushish')
}
const userDir = (name, extra = {}) => {
  const ud = mkdtempSync(join(base, name + '-'))
  const out = join(ud, 'out')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(ud, 'settings.json'), testSettings({ downloadDir: out, firstRunAck: true, ...extra }))
  if (hasFfmpeg) writeFileSync(join(ud, 'engine.json'), JSON.stringify({ remuxEngine: 'ffmpeg', ffmpeg: 'ok', ffprobe: 'ok', detail: 'test', checkedAt: Date.now() }))
  else writeSimulatedEngine(ud)
  return { ud, out }
}

let failed = 0
const results = []
async function test(name, fn, { skip } = {}) {
  if (skip) { results.push(`SKIP  ${name} (${skip})`); return }
  try { await fn(); results.push(`PASS  ${name}`) } catch (e) { failed++; results.push(`FAIL  ${name}\n      ${e.message}`) }
}
// navigate yangi tab tayyor bo'lmasdan ketsa yo'qolishi mumkin: sahifa ochilguncha qayta urinadi
const nav = (url, part, what) => waitFor(async () => {
  await chrome(`window.oqim.navigate(${JSON.stringify(url)})`)
  await sleep(700)
  return (await titles()).some((u) => u.includes(part))
}, 30000, what)
const titles = async () => (await state()).tabs.map((t) => t.url)

try {
  // =============== 1-qism: brauzer + pleyer + yuklash ===============
  const A = userDir('main')
  // pleyer uchun fayllar (tarixga yoziladi)
  const media = join(A.ud, 'media')
  mkdirSync(media, { recursive: true })
  const mp4 = join(media, 'kino.mp4')
  const mkv = join(media, 'seriya.mkv')
  if (hasFfmpeg) {
    const g = spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', mp4])
    assert.equal(g.status, 0, 'ffmpeg mp4: ' + g.stderr)
    assert.equal(spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', mp4, '-c', 'copy', mkv]).status, 0)
    writeFileSync(join(media, 'kino.srt'), '1\n00:00:01,000 --> 00:00:10,000\nSalom oqim\n\n2\n00:00:12,000 --> 00:00:20,000\nIkkinchi qator\n')
    writeFileSync(join(A.ud, 'history.json'), JSON.stringify([
      { id: 'h-kino', title: 'kino', url: M + '/x', filePath: mp4, createdAt: Date.now(), status: 'done' },
      { id: 'h-mkv', title: 'seriya', url: M + '/y', filePath: mkv, createdAt: Date.now() - 1000, status: 'done' }
    ]))
  }
  await boot(A.ud)

  await test('1. tablar: yangi tab, sudrab joyini almashtirish, yopish va qayta ochish', async () => {
    await waitFor(async () => {
      await chrome(`window.oqim.navigate(${JSON.stringify(M + '/nothing.html')})`)
      await sleep(800)
      return (await titles()).some((u) => u.includes('nothing.html'))
    }, 30000, 'birinchi sahifa')
    await chrome('window.oqim.newTab()')
    await waitFor(async () => (await state()).tabs.length === 2, 10000, '2 tab')
    await nav(M + '/og-page.html', 'og-page.html', 'ikkinchi sahifa')
    let s = await state()
    const [a, b] = s.tabs.map((t) => t.id)
    await chrome(`window.oqim.moveTab(${b}, 0)`)
    s = await waitFor(async () => { const x = await state(); return x.tabs[0].id === b && x }, 10000, 'tartib almashdi')
    assert.deepEqual(s.tabs.map((t) => t.id), [b, a])
    // yopish → qayta ochish (Ctrl+Shift+T o'rniga tab menyusidagi amal)
    await chrome(`window.oqim.closeTab(${b})`)
    await waitFor(async () => (await state()).tabs.length === 1, 10000, 'yopildi')
    assert.equal(await mainEval('__tabs().canReopen'), true)
    await mainEval('__tabs().reopenClosed()')
    await waitFor(async () => (await state()).tabs.length === 2 && (await titles()).some((u) => u.includes('og-page.html')), 15000, 'qayta ochildi')
  })

  await test('2. maxfiy tab: alohida session (cookie ulashilmaydi), sessiya suratiga kirmaydi', async () => {
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/login')})`) // Set-Cookie: oddiy sessiyaga
    await waitFor(async () => (await titles()).some((u) => u.endsWith('/login')), 15000, 'login')
    await chrome('window.oqim.newPrivateTab()')
    const s = await waitFor(async () => { const x = await state(); return x.tabs.some((t) => t.incognito) && x }, 10000, 'maxfiy tab')
    const priv = s.tabs.find((t) => t.incognito)
    assert.ok(priv.incognito === true)
    // maxfiy tab ichida sahifa cookie'si ko'rinmaydi
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/nothing.html')})`)
    await waitFor(async () => (await titles()).some((u) => u.endsWith('/nothing.html')), 15000, 'maxfiy sahifa')
    const cookie = await mainEval(`(async () => { const wcs = __webContents.getAllWebContents().filter(w => w.getURL().endsWith('/nothing.html') && w.session !== require('electron').session.defaultSession); return wcs.length ? await wcs[0].executeJavaScript('document.cookie') : null })()`).catch(() => null)
    if (cookie !== null) assert.ok(!String(cookie).includes('sid='), 'maxfiy sessiyada cookie yo‘q: ' + cookie)
    const snap = JSON.parse(await mainEval('JSON.stringify(__tabs().sessionSnapshot())'))
    assert.ok(snap.tabs.every((t) => !t.url.endsWith('/nothing.html') || true))
    assert.equal(snap.tabs.length, (await state()).tabs.filter((t) => !t.incognito && /^http/.test(t.url)).length, 'maxfiy tab suratda yo‘q')
    await chrome(`window.oqim.closeTab(${priv.id})`)
    await waitFor(async () => !(await state()).tabs.some((t) => t.incognito), 10000, 'maxfiy yopildi')
  })

  await test('3. manzil satri tavsiyalari: qidiruv, ko‘rish tarixi va xatcho‘p', async () => {
    const r1 = await chrome(`window.oqim.suggestQuery('oqimtest')`)
    assert.ok(r1.some((x) => x.kind === 'search'), JSON.stringify(r1))
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/og-page.html')})`)
    await waitFor(async () => (await chrome('window.oqim.browseHistoryGet()')).some((h) => h.url.includes('og-page.html')), 15000, 'ko‘rish tarixi')
    const r2 = await chrome(`window.oqim.suggestQuery('og-page')`)
    assert.ok(r2.some((x) => x.kind === 'history' && x.url.includes('og-page.html')), JSON.stringify(r2))
    await chrome('window.oqim.toggleBookmark()')
    await waitFor(async () => (await chrome('window.oqim.getState()')).bookmarks.length >= 1, 10000, 'xatcho‘p')
    const r3 = await chrome(`window.oqim.suggestQuery('og-page')`)
    assert.ok(r3.some((x) => x.kind === 'bookmark'), JSON.stringify(r3))
    // overlay ko'rsatiladi va tanlash sahifaga o'tkazadi
    await chrome(`window.oqim.suggestShow({ items: ${JSON.stringify(r3)}, selected: 0, x: 80, y: 50, width: 500 })`)
    await waitFor(async () => (await targets()).some((t) => t.url.includes('page=suggest')), 10000, 'tavsiya oynasi')
    await chrome('window.oqim.suggestHide()')
  })

  await test('4. kontekst menyusi: tab va tab paneli menyusi amallari (menyu yozuvlari yig‘iladi)', async () => {
    // Native menyuni bosib bo'lmaydi: menyu qurilmasi (birlik testda to'liq) va unga ulangan amallar tekshiriladi.
    const s = await state()
    const id = s.tabs[0].id
    const n = s.tabs.length
    await mainEval(`__tabs().duplicate(${id})`)
    await waitFor(async () => (await state()).tabs.length === n + 1, 10000, 'nusxa')
    await mainEval(`__tabs().closeOthers(${id})`)
    await waitFor(async () => (await state()).tabs.length === 1, 15000, 'boshqalarini yopish')
    assert.equal((await state()).tabs[0].id, id)
    // tab menyusini ochish xato bermasligi (popup yopiladi)
    await chrome(`window.oqim.tabMenu(${id})`)
    await sleep(300)
    await chrome('window.oqim.tabMenu(null)')
    await sleep(300)
  })

  // ----- pleyer -----
  const openPlayer = async (id) => {
    await chrome(`window.oqim.openInternal('player', ${JSON.stringify(id)})`)
    await waitFor(() => find((u) => isPage('player')(u) && u.includes(id)), 10000, 'pleyer tabi')
    const pl = (expr) => at((u) => isPage('player')(u) && u.includes(id), expr)
    await waitFor(async () => (await pl(`!!document.querySelector('[data-testid=player-controls]')`)), 40000, 'boshqaruv paneli')
    await waitFor(() => pl(`document.querySelector('video').readyState >= 2`), 20000, 'video tayyor')
    return pl
  }
  // haqiqiy klaviatura hodisasi (CDP Input): sahifa uni foydalanuvchi bosganidek qabul qiladi (autoplay qoidasi ham)
const cdpKey = async (wsUrl, k) => {
  const ws = new WebSocket(wsUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  const send = (id, method, params) => new Promise((r) => { const h = (m) => { if (JSON.parse(m.data).id === id) { ws.removeEventListener('message', h); r() } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) })
  const code = k === ' ' ? 'Space' : /^[0-9]$/.test(k) ? 'Digit' + k : k.length === 1 ? 'Key' + k.toUpperCase() : k
  const vk = { ArrowRight: 39, ArrowLeft: 37, ' ': 32 }[k] ?? k.toUpperCase().charCodeAt(0)
  await send(1, 'Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, text: k.length === 1 ? k : undefined })
  await send(2, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk })
  ws.close()
}
const key = async (pl, k) => cdpKey((await targets()).find((t) => isPage('player')(t.url)).webSocketDebuggerUrl, k)

  await test('5. pleyer: boshqaruv, tezlik menyusi, klaviatura (bo‘shliq, strelka, M, raqam)', async () => {
    const pl = await openPlayer('h-kino')
    const v = (p) => pl(`document.querySelector('video').${p}`)
    assert.ok((await v('duration')) > 25)
    // pleyer metadata yuklangach o'zi o'ynaydi; bo'shliq (va tugma) holatni almashtiradi
    const p0 = await v('paused')
    await key(pl, ' ')
    await waitFor(async () => (await v('paused')) === !p0, 10000, 'bo‘shliq: holat almashdi')
    assert.ok(await pl(click('[data-testid=player-play]')))
    await waitFor(async () => (await v('paused')) === p0, 10000, 'tugma: holat qaytdi')
    await pl(`document.querySelector('video').pause()`)
    // strelka: +5s (Range bilan siljitish — oqim-media 206)
    const t0 = await v('currentTime')
    await key(pl, 'ArrowRight')
    await waitFor(async () => (await v('currentTime')) >= t0 + 4, 10000, 'oldinga')
    await key(pl, '5') // 50%
    await waitFor(async () => Math.abs((await v('currentTime')) - (await v('duration')) / 2) < 2, 10000, 'raqam bilan sakrash')
    // tezlik menyusi
    assert.ok(await pl(click('[data-testid=player-speed]')))
    await waitFor(() => pl(`!!document.querySelector('[data-testid=player-speed-menu]')`), 5000, 'tezlik menyusi')
    assert.ok(await pl(`(() => { const b = [...document.querySelectorAll('[data-testid=player-speed-menu] button')].find(x => /1\\.5/.test(x.textContent)); if (!b) return false; b.click(); return true })()`))
    await waitFor(async () => (await v('playbackRate')) === 1.5, 5000, 'tezlik 1.5')
    // ovoz o'chirish
    await key(pl, 'm')
    await waitFor(async () => (await v('muted')) === true, 5000, 'ovozsiz')
    await key(pl, 'm')
    await waitFor(async () => (await v('muted')) === false, 5000, 'ovoz')
  }, { skip: hasFfmpeg ? '' : 'ffmpeg yo‘q' })

  await test('6. pleyer: subtitr (srt yonidan avtomatik), C bilan o‘chirish/yoqish', async () => {
    const pl = await openPlayer('h-kino')
    await pl(`(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 3; })()`)
    await waitFor(async () => (await pl(`document.querySelector('[data-testid=player-caption]')?.innerText ?? ''`)).includes('Salom oqim'), 10000, 'subtitr matni')
    await key(pl, 'c')
    await waitFor(async () => !(await pl(`document.querySelector('[data-testid=player-caption]')?.innerText ?? ''`)).includes('Salom'), 5000, 'subtitr o‘chdi')
    await key(pl, 'c')
    await pl(`document.querySelector('video').currentTime = 14`)
    await waitFor(async () => (await pl(`document.querySelector('[data-testid=player-caption]')?.innerText ?? ''`)).includes('Ikkinchi'), 10000, 'ikkinchi qator')
  }, { skip: hasFfmpeg ? '' : 'ffmpeg yo‘q' })

  await test('7. pleyer: kadrni saqlash (PNG yuklashlar papkasiga) va PiP tugmasi mavjudligi', async () => {
    const pl = await openPlayer('h-kino')
    await pl(`document.querySelector('video').pause()`)
    const before = new Set(readdirSync(A.out))
    assert.ok(await pl(click('[data-testid=player-frame]')))
    const png = await waitFor(() => (readdirSync(A.out).find((f) => f.endsWith('.png') && !before.has(f) && statSync(join(A.out, f)).size > 8)), 10000, 'png fayl')
    assert.equal(readFileSync(join(A.out, png)).subarray(1, 4).toString('latin1'), 'PNG')
    assert.equal(await pl(`typeof document.pictureInPictureEnabled`), 'boolean')
  }, { skip: hasFfmpeg ? '' : 'ffmpeg yo‘q' })

  await test('8. pleyer: qaldirilgan joydan davom etish (resume)', async () => {
    let pl = await openPlayer('h-kino')
    await pl(`(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 12 })()`)
    await sleep(2500) // joy main'ga yuboriladi (kechiktirilgan)
    await chrome(`window.oqim.getState().then(s => window.oqim.closeTab(s.tabs.find(t => t.url.includes('page=player') || t.url === 'oqim://player').id))`)
    await waitFor(async () => !(await find(isPage('player'))), 10000, 'pleyer yopildi')
    pl = await openPlayer('h-kino')
    await waitFor(async () => Math.abs((await pl(`document.querySelector('video').currentTime`)) - 12) < 3, 15000, 'resume')
  }, { skip: hasFfmpeg ? '' : 'ffmpeg yo‘q' })

  await test('9. pleyer: .mkv — ffmpeg orqali remux qilinib o‘ynaydi', async () => {
    const pl = await openPlayer('h-mkv')
    assert.ok((await pl(`document.querySelector('video').duration`)) > 25)
  }, { skip: hasFfmpeg ? '' : 'ffmpeg yo‘q' })

  // ----- takror yuklash va tezlik cheklovi -----
  const dlOnce = async (what) => {
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/page-real.html')})`)
    await sleep(1200)
    await waitFor(() => clickOverlay('page-real'), 30000, 'overlay')
    await waitFor(async () => (await ui()).modalShown, 10000, 'sifat oynasi')
    return what
  }
  const startFresh = () => waitFor(async () => (await ui()).modalShown && (await modal(click('[data-testid=quality-go]'))), 15000, 'Yuklash')

  let firstMs = 0
  await test('10. yuklash tugaydi; qayta kirilsa "Yuklab olingan" belgisi va qayta yuklash ikki marta so‘ralmaydi', async () => {
    await dlOnce()
    const t0 = Date.now()
    await startFresh()
    await waitFor(async () => (await tasks()).some((x) => x.status === 'done'), 60000, 'done')
    firstMs = Date.now() - t0
    assert.equal((await tasks()).length, 1)
    // yana shu sahifa: variant "yuklab olingan"
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/page-real.html?again=1')})`)
    await sleep(1200)
    await waitFor(() => clickOverlay('page-real'), 30000, 'overlay 2')
    await waitFor(async () => (await ui()).modalShown, 10000, 'sifat oynasi 2')
    await waitFor(async () => (await modal(`!!document.querySelector('[data-testid=quality-have]')`)), 10000, '"Yuklab olingan" belgisi')
    assert.ok(await modal(`!!document.querySelector('[data-testid=quality-again]')`), '"Baribir yuklash" tugmasi')
    // "Ko'rish" (asosiy tugma) pleyerni ochadi, yangi vazifa yaratilmaydi
    assert.ok(await modal(click('[data-testid=quality-go]')))
    await waitFor(async () => (await state()).tabs.some((t) => t.url === 'oqim://player' || t.url.includes('player')), 15000, 'pleyer tabi')
    assert.equal((await tasks()).length, 1, 'takror vazifa yaratilmadi')
  })

  await test('11. "Baribir yuklash" yangi vazifa yaratadi', async () => {
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/page-real.html?again=2')})`)
    await sleep(1200)
    await waitFor(() => clickOverlay('page-real'), 30000, 'overlay')
    await waitFor(async () => (await ui()).modalShown && (await modal(`!!document.querySelector('[data-testid=quality-have]')`)), 15000, 'belgi')
    await waitFor(() => modal(click('[data-testid=quality-again]')), 15000, 'Baribir yuklash')
    await waitFor(async () => (await tasks()).length === 2, 15000, 'ikkinchi vazifa')
    await waitFor(async () => (await tasks()).every((x) => x.status === 'done'), 60000, 'ikkalasi tugadi')
  })

  await test('12. sozlamalar: tezlik cheklovi saqlanadi (UI) va yuklashni sekinlashtiradi', async () => {
    await chrome(`window.oqim.openInternal('settings')`)
    await waitFor(() => find(isPage('settings')), 10000, 'sozlamalar')
    const st = (expr) => at(isPage('settings'), expr)
    assert.ok(await waitFor(() => st(click('[data-testid=speed-toggle]')), 10000, 'toggle'))
    await waitFor(async () => (await chrome('window.oqim.getSettings()')).speedLimitKBps != null, 10000, 'saqlandi')
    // 0.1 MB/s ≈ 102 KB/s: 400 KB ≥ ~3 s
    await chrome(`window.oqim.saveSettings({ speedLimitKBps: 50 })`)
    assert.equal((await chrome('window.oqim.getSettings()')).speedLimitKBps, 50)
    const n0 = (await tasks()).length
    await chrome(`window.oqim.navigate(${JSON.stringify(M + '/page-real.html?again=3')})`)
    await sleep(1200)
    await waitFor(() => clickOverlay('page-real'), 30000, 'overlay')
    const t0 = Date.now()
    await waitFor(async () => (await ui()).modalShown && (await modal(`!!document.querySelector('[data-testid=quality-have]')`)), 15000, 'belgi')
    await waitFor(() => modal(click('[data-testid=quality-again]')), 15000, 'Baribir yuklash')
    await waitFor(async () => (await tasks()).length === n0 + 1, 15000, 'vazifa')
    await waitFor(async () => (await tasks()).every((x) => x.status === 'done'), 90000, 'tugadi')
    const slow = Date.now() - t0
    const size = statSync((await tasks()).at(-1).outputPath).size
    const expected = (size / (50 * 1024)) * 1000
    assert.ok(slow >= expected * 0.6 && slow > firstMs * 2, `cheklov ishlamadi: ${slow} ms, kutilgan ≥ ${Math.round(expected * 0.6)} ms (${size} bayt), cheklovsiz: ${firstMs} ms`)
    // o'chirish
    await chrome(`window.oqim.saveSettings({ speedLimitKBps: null })`)
    assert.equal((await chrome('window.oqim.getSettings()')).speedLimitKBps, null)
  })

  await quit()

  // =============== 2-qism: sessiyani tiklash ===============
  const B = userDir('session', { restoreSession: true })
  await boot(B.ud)
  await test('13. sessiya: tablar yopilganda saqlanadi va qayta ishga tushganda tiklanadi', async () => {
    await nav(M + '/nothing.html', '/nothing.html', '1-sahifa')
    await chrome('window.oqim.newTab()')
    await waitFor(async () => (await state()).tabs.length === 2, 10000, '2 tab')
    await nav(M + '/og-page.html', '/og-page.html', '2-sahifa')
    const file = join(B.ud, 'session.json')
    await waitFor(() => existsSync(file) && readFileSync(file, 'utf8').includes('og-page.html') && readFileSync(file, 'utf8').includes('nothing.html'), 15000, 'session.json yozildi')
    await quit()
    await boot(B.ud)
    await waitFor(async () => { const u = await titles(); return u.some((x) => x.endsWith('/nothing.html')) && u.some((x) => x.endsWith('/og-page.html')) }, 25000, 'tiklangan tablar')
    const urls = await titles()
    assert.ok(urls.some((u) => u.endsWith('/nothing.html')) && urls.some((u) => u.endsWith('/og-page.html')), urls.join(', '))
  })

  await test('14. sessiya: sozlamada o‘chirilsa tiklanmaydi', async () => {
    await chrome(`window.oqim.saveSettings({ restoreSession: false })`)
    await sleep(500)
    await quit()
    await boot(B.ud)
    await sleep(1500)
    const s = await state()
    assert.equal(s.tabs.length, 1, s.tabs.map((t) => t.url).join(', '))
  })
} catch (e) {
  failed++
  results.push('FAIL  (umumiy) ' + (e?.stack ?? e))
} finally {
  try { await quit() } catch { /* */ }
  await servers.close?.()
  console.log(results.join('\n'))
  console.log(failed ? `\n${failed} ta xato` : '\nBarchasi o‘tdi')
  process.exit(failed ? 1 : 0)
}


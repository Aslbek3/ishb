// E2E: yuklash menejeri interfeysi. node test/e2e-ui.mjs  (avval `npm run build`).
// overlay → sifat oynasi → yuklash → indikator → pauza → davom → bekor → tarix → pleyer, sozlamalar, DRM, birinchi ochilish.
// ffmpeg bloklangan muhit uchun: OQIM_TEST_BINDIR (yt-dlp.exe + ffmpeg/ffprobe) — zaxira rejim ishlatiladi.
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { startServers } from './server.mjs'
import { cdpEval, startWatchdog, stopWithin, testSettings, writeSimulatedEngine } from './helpers.mjs'

startWatchdog(25 * 60_000, 'e2e-ui')

const root = resolve(fileURLToPath(import.meta.url), '../..')
const appDir = process.env.OQIM_APP_DIR || root
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const BIN = process.env.OQIM_TEST_BINDIR || join(root, '.test-bin')
const CDP = 9336
const INSPECT = 9337
let M = '' // startServers() dan keyin to'ldiriladi (port OS tomonidan beriladi)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(BIN, 'yt-dlp.exe'))) { console.log('SKIP: yt-dlp.exe topilmadi:', BIN); process.exit(0) }

const evalAt = (wsUrl, expression) => cdpEval(wsUrl, expression)
const targets = async () => (await fetch(`http://127.0.0.1:${CDP}/json`)).json()
const find = async (pred) => (await targets()).find((t) => t.type === 'page' && pred(t.url))
const at = async (pred, expr) => {
  const t = await find(pred)
  if (!t) throw new Error('target yo‘q')
  return evalAt(t.webSocketDebuggerUrl, expr)
}
const isPage = (p) => (u) => u.includes(`page=${p}`)
const chrome = (expr) => at(isPage('chrome'), expr)
const modal = (expr) => at(isPage('modal'), expr)
const mainEval = async (expr) => evalAt((await (await fetch(`http://127.0.0.1:${INSPECT}/json`)).json())[0].webSocketDebuggerUrl, expr)
const ui = async () => JSON.parse(await mainEval('JSON.stringify(__ui())'))
async function waitFor(fn, ms = 60000, what = '') {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await sleep(250) }
  throw new Error(`timeout ${what}; last=${last instanceof Error ? last.message : JSON.stringify(last)}`)
}
const tasks = () => chrome('window.oqim.downloadList()')
const waitTask = async (pred, ms, what) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const t = (await tasks()).find(pred)
    if (t) return t
    await sleep(250)
  }
  throw new Error(`timeout ${what}; vazifalar=${JSON.stringify((await tasks()).map((x) => [x.status, x.errorCode, String(x.errorDetail).slice(0, 200), x.outputPath.split(/[\\/]/).pop(), x.warnings]))}`)
}
const clickOverlay = (urlPart) =>
  at((u) => u.startsWith(M) && u.includes(urlPart), `(() => { const o = document[Symbol.for('oqim.overlay')]; const b = o && o.wrap.querySelector('.fab'); if (!b) return false; b.click(); return true })()`)
const click = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true })()`
const text = 'document.body.innerText'

const servers = await startServers()
M = servers.main
const userData = mkdtempSync(join(tmpdir(), 'oqim-ui-'))
const out = join(userData, 'out')
mkdirSync(out, { recursive: true })
writeFileSync(join(userData, 'settings.json'), testSettings({ downloadDir: out }))
writeSimulatedEngine(userData)
let app
const launch = () => {
  app = spawn(electron, [appDir, `--remote-debugging-port=${CDP}`, `--inspect=${INSPECT}`, `--user-data-dir=${userData}`], {
    env: { ...process.env, OQIM_BIN_DIR: BIN, OQIM_E2E: '1' },
    stdio: ['ignore', 'ignore', 'pipe']
  })
  let err = ''
  app.stderr.on('data', (c) => { err = (err + c).slice(-1500) })
  const me = app
  app.once('exit', (code, sig) => { if (process.env.OQIM_E2E_DEBUG) console.log('[app exit]', code, sig, err.replace(/\s+/g, ' ').slice(-600)); void me })
}
const quit = async () => {
  // eski jarayon to'liq chiqmaguncha (debug porti va userData qulfi bo'shamaguncha) kutamiz
  const exited = new Promise((r) => app.once('exit', r))
  app.kill()
  await Promise.race([exited, sleep(15000)])
  // debug portlari (CDP/inspect) haqiqatan bo'shaguncha kutamiz: aks holda yangi nusxa 'bind() ... only one usage' bilan chiqib ketadi
  for (const port of [CDP, INSPECT]) {
    for (let i = 0; i < 60; i++) {
      const busy = await new Promise((r) => { const c = connect(port, '127.0.0.1'); c.once('connect', () => { c.destroy(); r(true) }); c.once('error', () => r(false)) })
      if (!busy) break
      await sleep(500)
    }
  }
  await sleep(1500)
}
let failed = 0
const results = []
async function test(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`) } catch (e) { failed++; results.push(`FAIL  ${name}\n      ${e.message}`) }
}
const go = async (url) => { await chrome(`window.oqim.navigate(${JSON.stringify(url)})`) }
let doneTaskId = null

try {
  launch()
  await waitFor(async () => (await find(isPage('chrome'))) && (await targets()).length && (await mainEval('typeof __ui')) === 'function', 40000, 'ishga tushish')

  // OQIM_TEST bu skriptda QASDDAN qo'yilmaydi: haqiqiy birinchi ochilish xatti-harakati tekshiriladi
  await test('1. birinchi ochilish: eslatma chiqadi, tasdiqlanadi va qayta chiqmaydi', async () => {
    await waitFor(async () => (await ui()).modalShown && (await modal(text)).includes('Faqat yuklashga ruxsat berilgan'), 20000, 'eslatma')
    assert.ok(await modal(click('[data-testid=firstrun-ok]')))
    await waitFor(async () => !(await ui()).modalShown, 10000, 'yopilish')
    assert.equal((await chrome('window.oqim.getSettings()')).firstRunAck, true)
  })

  await test('2. overlay tugmasi → sifat oynasi (ro‘yxat, Yuklash, Bekor); Bekor yopadi', async () => {
    await go(`${M}/page-tsreal.html`)
    await waitFor(() => clickOverlay('page-tsreal'), 30000, 'overlay tugmasi')
    await waitFor(async () => (await ui()).modalShown, 10000, 'oyna ochilishi')
    const t = await waitFor(async () => { const s = await modal(text); return s.includes('Yuklash') && s.includes('Bekor') && s }, 10000, 'dialog matni')
    assert.ok(await modal('document.querySelectorAll("[data-testid=quality-option]").length') >= 1, t)
    const b = (await ui()).modal
    assert.ok(b.width > 600 && b.height > 400, 'oyna butun maydonni egallaydi ' + JSON.stringify(b))
    await modal(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Bekor').click()`)
    await waitFor(async () => !(await ui()).modalShown, 10000, 'Bekor yopishi')
    assert.equal((await tasks()).length, 0, 'Bekor yuklashni boshlamaydi')
  })

  await test('3. Yuklash: sarlavha konteksti bilan darhol boshlanadi, oyna yopiladi, indikator chiqadi', async () => {
    await clickOverlay('page-tsreal')
    await waitFor(async () => (await ui()).modalShown && (await modal(click('[data-testid=quality-go]'))), 15000, 'Yuklash tugmasi')
    const t = await waitTask(() => true, 15000, 'vazifa')
    assert.deepEqual(t.headers, {}, 'renderer cookie/sarlavhalarni ko‘rmaydi')
    const real = JSON.parse(await mainEval('JSON.stringify(__queueList()[0].headers)'))
    assert.equal(real.cookie ?? real.Cookie, 'sid=oqim123', 'main‘da to‘liq sarlavha konteksti saqlangan: ' + JSON.stringify(real))
    assert.ok(t.title.startsWith('tsreal'), t.title)
    assert.ok(t.pageUrl.includes('/page-tsreal.html'))
    assert.equal(t.kind, 'hls')
    assert.ok(t.outputPath.startsWith(out), t.outputPath)
    await waitFor(async () => !(await ui()).modalShown, 10000, 'oyna yopilishi')
    const u = await waitFor(async () => { const x = await ui(); return x.indicatorShown && x }, 10000, 'indikator')
    assert.ok(u.indicator.x + u.indicator.width <= u.win.width && u.indicator.y + u.indicator.height <= u.win.height && u.indicator.x > u.win.width / 2, 'pastki o‘ng burchak ' + JSON.stringify(u))
    await waitFor(async () => (await at(isPage('indicator'), 'document.querySelector("[data-testid=indicator]")?.innerText ?? ""')).includes('%') || (await at(isPage('indicator'), 'document.body.innerText')).includes('Batafsil'), 15000, 'indikator matni')
  })

  await test('4. yuklashlar tabi: faol tepada; pauza → davom → bekor; tugaganlar pastda', async () => {
    assert.ok(await chrome(click('[data-testid=open-downloads]')))
    await waitFor(() => find(isPage('downloads')), 10000, 'tab')
    const dl = (expr) => at(isPage('downloads'), expr)
    const row = (st) => `document.querySelector('[data-testid=dl-row][data-status=${st}]')`
    await waitFor(async () => (await tasks()).find((x) => x.status === 'active' && x.bytesDone > 0), 180000, 'faol + bayt')
    assert.ok(await dl(click('[data-testid=dl-row][data-status=active] [data-act=pause]')))
    await waitFor(() => dl(`!!${row('paused')}`), 30000, 'paused')
    assert.ok(await dl(click('[data-testid=dl-row][data-status=paused] [data-act=resume]')))
    await waitFor(() => dl(`!!${row('active')} || !!${row('queued')}`), 30000, 'davom')
    await waitFor(async () => (await tasks()).find((x) => x.status === 'active' && x.bytesDone > 0), 120000, 'qayta faol')
    assert.ok(await dl(click('[data-testid=dl-row][data-status=active] [data-act=cancel]')))
    await waitFor(() => dl(`!!${row('cancelled')}`), 30000, 'cancelled')
    const s = await dl(text)
    assert.ok(/tugaganlar/i.test(s) && !/^faol$/im.test(s), s.slice(0, 200))
    await waitFor(async () => !(await ui()).indicatorShown, 10000, 'indikator yashirinishi')
  })

  await test('5. to‘liq yuklash tugaydi (mp4); tugaganlar ro‘yxatda', async () => {
    await chrome(`window.oqim.getState().then(s => window.oqim.switchTab(s.tabs.find(t => t.url.includes('page-tsreal')).id))`)
    await go(`${M}/page-tsreal.html?s=300`)
    await sleep(1500)
    await waitFor(() => clickOverlay('page-tsreal'), 30000, 'overlay')
    await waitFor(async () => (await ui()).modalShown && (await modal(click('[data-testid=quality-go]'))), 15000, 'Yuklash')
    const t = await waitTask((x) => x.status === 'done', 240000, 'done')
    doneTaskId = t.id
    assert.ok(t.outputPath.endsWith('.mp4'), t.outputPath)
    assert.equal(readFileSync(t.outputPath).subarray(4, 8).toString('latin1'), 'ftyp')
  })

  await test('6. tarix: sana, holat; "Papkani ochish"/"Ochish" faqat tayyorlarda; 100 tadan oshmaydi', async () => {
    assert.ok(await chrome(click('[data-testid=open-history]')))
    await waitFor(() => find(isPage('history')), 10000, 'tab')
    const s = await waitFor(async () => { const x = await at(isPage('history'), text); return x.includes('Tayyor') && x.includes('Bekor qilingan') && x }, 15000, 'qatorlar')
    assert.ok(/\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(s), 'sana: ' + s)
    const done = await at(isPage('history'), `[...document.querySelectorAll('[data-testid=hist-row]')].map(r => ({ st: r.dataset.status, btns: [...r.querySelectorAll('button')].map(b => b.textContent) }))`)
    assert.ok(done.some((r) => r.st === 'done' && r.btns.includes('Papkani ochish') && r.btns.includes('Ochish')))
    assert.ok(done.filter((r) => r.st === 'cancelled').every((r) => r.btns.length === 0))
    const hist = await chrome('window.oqim.historyGet()')
    assert.ok(hist.length <= 100)
  })

  await test('7. pleyer: "Ochish" → <video> (o‘z boshqaruv paneli), fayl oqim-media orqali Range bilan beriladi', async () => {
    assert.ok(await at(isPage('history'), `(() => { const r = document.querySelector('[data-testid=hist-row][data-status=done] [data-act=open]'); r.click(); return true })()`))
    await waitFor(() => find(isPage('player')), 10000, 'pleyer tabi')
    const v = await waitFor(() => at(isPage('player'), `(() => { const v = document.querySelector('video'); return v && { controls: v.controls, src: v.src } })()`), 10000, 'video')
    assert.equal(v.controls, false) // standart panel o‘rniga o‘zimiznikasi
    // sinov fayli sintetik: dekodlanmasa pleyer xato oynasini ko'rsatadi, aks holda boshqaruv paneli chiqadi
    await waitFor(() => at(isPage('player'), `!!document.querySelector('[data-testid=player-controls], [data-testid=player-error]')`), 10000, 'boshqaruv paneli yoki xato oynasi')
    assert.ok(v.src.startsWith('oqim-media://file/'), v.src)
    // protokol Range bilan beradi: brauzer metadata'ni o'qiy olishi kerak (dekodlash emas, konteyner)
    const m = await waitFor(() => at(isPage('player'), `(() => { const v = document.querySelector('video'); return v.readyState >= 1 ? { d: v.duration } : (v.error ? { err: v.error.code, msg: v.error.message } : false) })()`), 20000, 'video metadata')
    assert.ok(m.d > 0, JSON.stringify(m))
    const t = (await tasks()).find((x) => x.id === doneTaskId)
    assert.ok(t)
  })

  await test('8. pleyer: .ts fayl uchun ogohlantirish va tashqi pleyer tugmasi (video yo‘q)', async () => {
    await chrome(`window.oqim.getState().then(s => window.oqim.switchTab(s.tabs.find(t => t.url.includes('page-tsreal')).id))`)
    await go(`${M}/page-tsreal.html?v=hevc&s=100`)
    await sleep(1500)
    await waitFor(() => clickOverlay('page-tsreal'), 30000, 'overlay')
    await waitFor(async () => (await ui()).modalShown && (await modal(click('[data-testid=quality-go]'))), 15000, 'Yuklash')
    const t = await waitTask((x) => x.status === 'done' && x.outputPath.endsWith('.ts'), 240000, '.ts done')
    await waitFor(async () => (await chrome('window.oqim.historyGet()')).some((h) => h.id === t.id), 10000, 'tarixga tushishi')
    await chrome(`window.oqim.openInternal('player', ${JSON.stringify(t.id)})`)
    // ffmpeg ishlamasa: ogohlantirish + tashqi pleyer tugmasi; ishlasa: .ts mp4 ga o‘tkazilib video ochiladi
    const eng = await chrome('window.oqim.engineInfo()')
    const ffOk = !!eng && eng.ffmpeg === 'ok' && eng.remuxEngine === 'ffmpeg'
    const s = await waitFor(async () => { const p = (await targets()).filter((x) => x.url.includes('page=player') && x.url.includes(t.id))[0]; const r = p && (await evalAt(p.webSocketDebuggerUrl, 'JSON.stringify({ warn: !!document.querySelector("[data-testid=ts-warning]"), video: !!document.querySelector("video"), ext: [...document.querySelectorAll("button")].map(b => b.textContent.trim()) })')); return r && (JSON.parse(r).warn || (ffOk && JSON.parse(r).video)) && r }, 15000, 'ts pleyer')
    const j = JSON.parse(s)
    if (ffOk) assert.equal(j.video, true)
    else {
      assert.equal(j.warn, true)
      assert.equal(j.video, false)
      assert.ok(j.ext.includes('Tashqi pleyerda ochish'))
    }
  })

  await test('9. sozlamalar: papka, shablon, engineMode, binar holati, yt-dlp versiyasi, banner', async () => {
    assert.ok(await chrome(click('[data-testid=open-settings]')))
    await waitFor(() => find(isPage('settings')), 10000, 'tab')
    const st = (expr) => at(isPage('settings'), expr)
    const s = await waitFor(async () => { const x = await st(text); return /\d{4}\.\d+\.\d+/.test(x) && x }, 60000, 'yt-dlp versiyasi')
    const low = s.toLowerCase()
    for (const k of ['Yuklash papkasi', 'Fayl nomi shabloni', 'Video birlashtirish (ffmpeg)', 'Qayta tekshirish', 'Eslatmani qayta ko‘rsatish']) assert.ok(low.includes(k.toLowerCase()), k + ' :: ' + s)
    assert.ok(s.includes('bloklangan'), 'ffmpeg holati: ' + s)
    assert.ok(s.includes('ffmpeg ishlamaydi, zaxira rejim. HEVC videolar mp4 bo‘lmaydi.'))
    const v = await chrome(`window.oqim.saveSettings({ fileTemplate: '{sayt} - {sarlavha}' })`)
    assert.equal(v.fileTemplate, '{sayt} - {sarlavha}')
    assert.equal((await chrome(`window.oqim.saveSettings({ fileTemplate: 'xato' })`)).fileTemplate, '{sarlavha}', 'noto‘g‘ri shablon standartga qaytadi')
    assert.equal(await chrome(`window.oqim.setEngineMode('js')`), 'js')
    await chrome(`window.oqim.setEngineMode('auto')`)
    assert.ok(await st(click('button.dl-btn:last-of-type')) !== undefined)
  })

  await test('10. banner yuklashlar tabida ham doimiy', async () => {
    const s = await at(isPage('downloads'), text)
    assert.ok(s.includes('HEVC videolar mp4 bo‘lmaydi'), s.slice(0, 200))
  })

  await test('11. DRM: ro‘yxat o‘rniga tushuntirish va "Baribir urinish"', async () => {
    await chrome(`window.oqim.getState().then(s => window.oqim.switchTab(s.tabs.find(t => t.url.includes('page-tsreal')).id))`)
    await go(`${M}/page-drm.html`)
    await waitFor(() => clickOverlay('page-drm'), 30000, 'overlay (DRM)')
    await waitFor(async () => (await ui()).modalShown && (await modal('!!document.querySelector("[data-testid=drm-note]")')), 15000, 'DRM oynasi')
    assert.equal(await modal('document.querySelectorAll("[data-testid=quality-option]").length'), 0)
    assert.equal(await modal('!!document.querySelector("[data-testid=quality-go]")'), false)
    const before = (await tasks()).length
    assert.ok(await modal(click('[data-testid=drm-try]')))
    await waitFor(async () => (await tasks()).length === before + 1, 15000, 'urinish vazifasi')
    const t = (await tasks()).find((x) => x.url.includes('hls-drm'))
    await chrome(`window.oqim.downloadCancel(${JSON.stringify(t.id)})`)
  })

  await test('11b. sifat ro‘yxati: balandlik, kodek, taxminiy hajm; alohida audio qatori', async () => {
    await go(`${M}/page-hls.html`)
    await waitFor(() => clickOverlay('page-hls'), 30000, 'overlay (HLS)')
    await waitFor(async () => (await ui()).modalShown && (await modal('document.querySelectorAll("[data-testid=quality-option]").length')) >= 2, 15000, 'variantlar')
    const rows = await modal('[...document.querySelectorAll("[data-testid=quality-option]")].map(r => r.innerText.replace(/\\s+/g, " ").trim())')
    assert.ok(rows.every((r) => /\d+p/.test(r)), JSON.stringify(rows))
    assert.ok(rows.some((r) => /H\.264|HEVC|AAC|AV1|VP9|avc|hvc/i.test(r)), 'kodek: ' + JSON.stringify(rows))
    assert.ok(rows.some((r) => /taxminan/.test(r)), 'taxminiy hajm: ' + JSON.stringify(rows))
    const a = await modal('document.querySelector("[data-testid=audio-line]")?.innerText ?? ""')
    assert.ok(a.startsWith('Audio'), 'audio qatori: ' + JSON.stringify(a))
    await modal(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Bekor').click()`)
    await waitFor(async () => !(await ui()).modalShown, 10000, 'yopilish')
  })

  await quit()
  launch()
  await waitFor(async () => (await find(isPage('chrome'))) && (await mainEval('typeof __ui')) === 'function', 40000, 'qayta ishga tushish')

  await test('12. qayta ochilganda eslatma ko‘rsatilmaydi', async () => {
    await sleep(2500)
    assert.equal((await ui()).modalShown, false)
    assert.equal((await chrome('window.oqim.getSettings()')).firstRunAck, true)
  })

  await test('13. "Eslatmani qayta ko‘rsatish" sozlamalardan ochadi', async () => {
    await chrome(`window.oqim.showFirstRun()`)
    await waitFor(async () => (await ui()).modalShown && (await modal(text)).includes('Faqat yuklashga ruxsat berilgan'), 10000, 'qayta ochilish')
    await modal(click('[data-testid=firstrun-ok]'))
    await waitFor(async () => !(await ui()).modalShown, 10000, 'yopilish')
  })

  await quit()
  const gone = join(userData, 'yo‘q-papka')
  writeFileSync(join(userData, 'settings.json'), testSettings({ downloadDir: gone, firstRunAck: true }))
  launch()
  await waitFor(async () => (await find(isPage('chrome'))) && (await mainEval('typeof __ui')) === 'function', 40000, 'uchinchi ishga tushish')

  await test('14. papka mavjud emas: ogohlantirish va standart papkaga qaytish', async () => {
    const v = await waitFor(async () => { const x = await chrome('window.oqim.getSettings()'); return x.dirWarning && x }, 15000, 'ogohlantirish')
    assert.equal(v.dirWarning, gone)
    assert.equal(v.downloadDir, null)
    assert.ok(v.effectiveDir.endsWith('Oqim'), v.effectiveDir)
    await waitFor(() => chrome(click('[data-testid=open-settings]')), 15000, 'tugma')
    await waitFor(() => find(isPage('settings')), 10000, 'tab')
    const s = await waitFor(async () => { const x = await at(isPage('settings'), text); return x.includes('Tanlangan papka topilmadi') && x }, 15000, 'ogohlantirish matni')
    assert.ok(s.includes('yo‘q-papka'))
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

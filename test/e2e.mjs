// E2E: node test/e2e.mjs  (avval `npm run build`). Test serverlar va Electron'ni o'zi ishga tushiradi.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { startServers } from './server.mjs'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const CDP = 9333
const INSPECT = 9334
const M = 'http://127.0.0.1:8101'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function evalAt(wsUrl, expression) {
  const ws = new WebSocket(wsUrl)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  const res = await new Promise((resolve) => {
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.id === 1) resolve(d)
    }
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
  })
  ws.close()
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? 'eval error')
  return res.result?.result?.value
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json`)).json()
const mainEval = async (expr) => evalAt((await targets(INSPECT))[0].webSocketDebuggerUrl, expr)
const chromeEval = async (expr) => evalAt((await targets(CDP)).find((t) => t.url.includes('page=chrome')).webSocketDebuggerUrl, expr)

const entries = async () =>
  JSON.parse(
    await mainEval(`JSON.stringify([...__capture.sniffer.entries.values()].flat().map(e => ({
      kind: e.kind, url: e.url, contentType: e.contentType, contentLength: e.contentLength, drm: e.drm,
      headers: e.requestHeaders, variants: e.variants.map(v => ({ kind: v.kind, height: v.height })),
      segments: e.segmentCount, frameKey: e.frameKey ?? null })))`)
  )
const pageEval = (expr) =>
  mainEval(`__webContents.getAllWebContents().find(w => w.getURL().startsWith('http')).mainFrame.executeJavaScript(${JSON.stringify(expr)})`)
const frameStates = async () =>
  JSON.parse(
    await mainEval(`(async () => {
      const wc = __webContents.getAllWebContents().find(w => w.getURL().startsWith('http'))
      const out = []
      for (const f of wc.mainFrame.framesInSubtree) {
        out.push(await f.executeJavaScript("(() => { const o = document[Symbol.for('oqim.overlay')]; if (!o) return null; const b = o.wrap.querySelector('.fab'); return { n: o.P.entries.length, inner: !!o.P.inner, cls: b && b.className, text: b && b.textContent, w: innerWidth, hosts: document.querySelectorAll('*').length > 0 } })()").catch(() => null))
      }
      return JSON.stringify(out)
    })()`)
  )
async function waitFor(fn, ms = 12000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last } catch (e) { last = e }
    await sleep(300)
  }
  throw new Error('timeout; last=' + (last instanceof Error ? last.message : JSON.stringify(last)))
}
const go = async (url) => { await chromeEval(`window.oqim.navigate(${JSON.stringify(url)})`); await sleep(500) }

const servers = await startServers()
const userData = mkdtempSync(join(tmpdir(), 'oqim-e2e-'))
const app = spawn(electron, [root, `--remote-debugging-port=${CDP}`, `--inspect=${INSPECT}`, `--user-data-dir=${userData}`], {
  env: { ...process.env, OQIM_E2E: '1' },
  stdio: 'ignore'
})
let failed = 0
const results = []
async function test(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`) } catch (e) { failed++; results.push(`FAIL  ${name}\n      ${e.message}`) }
}

try {
  await waitFor(async () => (await targets(CDP)).some((t) => t.url.includes('page=chrome')) && (await targets(INSPECT)).length, 30000)
  await waitFor(() => mainEval('typeof __capture === "object"'), 15000)

  await test('1. to‘g‘ridan-to‘g‘ri mp4 URL (mainFrame) ushlanadi, tugma chiqadi', async () => {
    await go(`${M}/direct/video.mp4`)
    const e = await waitFor(async () => (await entries()).find((x) => x.url === `${M}/direct/video.mp4`))
    assert.equal(e.kind, 'file'); assert.equal(e.contentType, 'video/mp4'); assert.equal(e.contentLength, 500000)
    const st = await waitFor(async () => (await frameStates())[0])
    assert.equal(st.n, 1)
  })

  await test('1b. kengaytmasiz URL, Content-Type video/mp4', async () => {
    await go(`${M}/direct/noext?id=1`)
    const e = await waitFor(async () => (await entries()).find((x) => x.url.includes('/direct/noext')))
    assert.equal(e.kind, 'file')
  })

  await test('1c. HTML sahifa mainFrame sifatida yozuv yaratmaydi', async () => {
    await go(`${M}/page-empty.html`)
    await sleep(2500)
    assert.equal((await entries()).length, 0)
  })

  await test('2. preload=none <video src>, <source>, <audio> DOM skaneri bilan topiladi (so‘rovsiz)', async () => {
    servers.log.length = 0
    await go(`${M}/page-source.html`)
    const list = await waitFor(async () => { const l = await entries(); return l.length >= 2 && l })
    const urls = list.map((x) => x.url)
    assert.ok(urls.includes(`${M}/plain/video.mp4`), urls.join())
    assert.ok(urls.includes(`${M}/plain/audio.mp3`), urls.join())
    assert.ok(!servers.log.some((r) => r.url === '/plain/video.mp4'), 'video yuklanmagan bo‘lishi kerak')
    const v = list.find((x) => x.url.endsWith('/plain/video.mp4'))
    assert.ok(v.headers['user-agent'] && v.headers['referer'], JSON.stringify(v.headers))
    assert.equal((await waitFor(async () => (await frameStates())[0])).n, list.length)
  })

  await test('2b. DOM\'ga keyin qo‘shilgan video MutationObserver bilan topiladi', async () => {
    await go(`${M}/page-dynamic.html`)
    assert.ok(!(await entries()).some((x) => x.url.endsWith('late.mp4')))
    await waitFor(async () => (await entries()).some((x) => x.url === `${M}/plain/late.mp4`), 10000)
  })

  await test('3. Cookie sarlavhasi yozuvga tushadi (DOM skaner va haqiqiy so‘rov)', async () => {
    await go(`${M}/page-cookie.html`)
    const e = await waitFor(async () => (await entries()).find((x) => x.url === `${M}/secure/video.mp4` && x.headers.cookie))
    assert.match(e.headers.cookie, /sid=oqim123/)
    await pageEval(`(async()=>{const v=document.querySelector('video');v.muted=true;try{await v.play()}catch(e){}})()`)
    const real = await waitFor(async () => servers.log.find((r) => r.url === '/secure/video.mp4'))
    assert.match(real.headers.cookie ?? '', /sid=oqim123/)
    const after = await waitFor(async () => (await entries()).find((x) => x.url === `${M}/secure/video.mp4` && x.contentLength === 400000))
    assert.match(after.headers.cookie, /sid=oqim123/)
    assert.equal((await entries()).filter((x) => x.url === `${M}/secure/video.mp4`).length, 1)
  })

  await test('4. Range so‘rovlari va start/end/range parametrlari bitta yozuv bo‘ladi', async () => {
    await go(`${M}/page-range.html`)
    await waitFor(async () => servers.log.filter((r) => r.url.startsWith('/range/video.mp4')).length >= 7)
    await sleep(1000)
    const list = (await entries()).filter((x) => x.url.includes('/range/'))
    assert.equal(list.length, 1, JSON.stringify(list.map((x) => x.url)))
    assert.equal(list[0].url, `${M}/range/video.mp4`)
    assert.equal(list[0].contentLength, 1000000)
  })

  await test('5. HLS: cookie talab qiladigan master, sifatlar, segmentlar bog‘langan, bitta yozuv', async () => {
    await go(`${M}/page-hls.html`)
    const e = await waitFor(async () => (await entries()).find((x) => x.kind === 'hls' && x.url.endsWith('/hls/master.m3u8') && x.variants.length >= 4))
    assert.equal(e.variants.filter((v) => v.kind === 'video').map((v) => v.height).join(), '720,480,360')
    assert.equal(e.variants.filter((v) => v.kind === 'audio').length, 1)
    assert.match(e.headers.cookie, /sid=oqim123/)
    await sleep(1500)
    const all = await entries()
    assert.equal(all.filter((x) => x.kind === 'hls').length, 1, 'media playlistlar master ichida')
    assert.ok(!all.some((x) => x.url.endsWith('.ts')), 'segment alohida chiqmasligi kerak')
    assert.ok(all[0].segments >= 1)
  })

  await test('6. DRM (SAMPLE-AES/FairPlay) m3u8 belgilanadi', async () => {
    await go(`${M}/hls-drm/master.m3u8`)
    const e = await waitFor(async () => (await entries()).find((x) => x.url.includes('/hls-drm/')))
    assert.equal(e.drm, true)
    assert.match((await waitFor(async () => (await frameStates())[0])).cls, /drm/)
  })

  await test('7. iframe: ichki frame o‘z tugmasi, kichik frame ixcham, asosiy sahifada belgi', async () => {
    await go(`${M}/page-iframe.html`)
    await waitFor(async () => (await entries()).length >= 2, 12000)
    await sleep(2500)
    const st = await frameStates()
    const main = st[0]
    assert.ok(main && main.inner === true && main.n === 0, 'asosiy sahifada belgi: ' + JSON.stringify(st))
    assert.match(main.cls, /hint/)
    const subs = st.slice(1).filter(Boolean)
    assert.equal(subs.length, 2, JSON.stringify(st))
    const big = subs.find((s) => s.w >= 300), small = subs.find((s) => s.w < 300)
    assert.ok(big && big.n === 1 && !/compact/.test(big.cls), JSON.stringify(big))
    assert.ok(small && small.n === 1 && /compact/.test(small.cls), JSON.stringify(small))
  })
} finally {
  console.log('\n' + results.join('\n'))
  console.log(failed ? `\n${failed} ta test yiqildi` : '\nhammasi o‘tdi')
  app.kill()
  await servers.stop()
  await sleep(500)
  try { rmSync(userData, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(failed ? 1 : 0)
}

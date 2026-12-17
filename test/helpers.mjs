// Umumiy test yordamchilari: holat kutish (vaqt emas), yiqilganda artefakt yozish, --repeat N.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '../..')
export const ARTIFACT_DIR = join(root, 'test', '.artifacts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Oxirgi kuzatilgan vazifa + papka (artefakt uchun). */
export const ctx = {
  task: null,
  dir: null,
  validate: null,
  note: '',
  /** Progress log qatorlari (waitForState har qadamda yozadi) */
  log: [],
  /** Qadamlar: o'tganlar ro'yxati va yiqilgani (raqami bilan) */
  steps: { passed: [], failed: null },
  t0: Date.now()
}

/** Progress log: stdout'ga va artefakt uchun xotiraga. */
export function log(msg) {
  const line = `[+${((Date.now() - ctx.t0) / 1000).toFixed(1)}s] ${msg}`
  ctx.log.push(line)
  console.log(line)
}

const stepNo = (name) => Number(/^(\d+)/.exec(name)?.[1] ?? NaN)

/** Qadam natijasini yozadi (raqami nomning boshidan olinadi: "5. ..." -> 5). */
export function recordStep(name, error) {
  if (error) ctx.steps.failed = { n: stepNo(name), name, error: String(error?.message ?? error) }
  else ctx.steps.passed.push({ n: stepNo(name), name })
  log(`qadam ${error ? 'YIQILDI' : "o'tdi"}: ${name}`)
}

function head64(file) {
  try {
    const fd = openSync(file, 'r')
    try {
      const b = Buffer.alloc(64)
      const n = readSync(fd, b, 0, 64, 0)
      return b.subarray(0, n).toString('hex')
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

/**
 * Yiqilganda: vazifa obyekti, validatsiya natijasi, yt-dlp chiqishi (errorDetail), papka tarkibi va
 * chiqish fayli (hamda .part/.raw fayllar) ning birinchi 64 bayti → test/.artifacts/<vaqt>-<nom>/
 */
export async function dumpArtifacts(name, extra = {}) {
  const dir = join(ARTIFACT_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}${process.env.OQIM_REPEAT_INDEX ? '-r' + process.env.OQIM_REPEAT_INDEX : ''}-${name.replace(/[^\w.-]+/g, '_').slice(0, 60)}`)
  mkdirSync(dir, { recursive: true })
  const task = ctx.task
  writeFileSync(join(dir, 'task.json'), JSON.stringify(task, null, 2))
  writeFileSync(join(dir, 'ytdlp-output.txt'), String(task?.errorDetail ?? '(errorDetail yo‘q)') + '\n')
  const files = {}
  if (ctx.dir && existsSync(ctx.dir)) {
    for (const n of readdirSync(ctx.dir)) {
      const p = join(ctx.dir, n)
      try {
        if (statSync(p).isFile()) files[n] = { size: statSync(p).size, head64: head64(p) }
      } catch { /* o'chirilgan */ }
    }
  }
  let validation = null
  if (task?.outputPath && existsSync(task.outputPath) && ctx.validate) {
    try { validation = await ctx.validate(task.outputPath) } catch (e) { validation = { error: String(e) } }
  }
  writeFileSync(join(dir, 'steps.json'), JSON.stringify(ctx.steps, null, 2))
  writeFileSync(join(dir, 'wait.log'), ctx.log.join('\n') + '\n')
  writeFileSync(join(dir, 'files.json'), JSON.stringify({ outDir: ctx.dir, files, validation, note: ctx.note, ...extra }, null, 2))
  return dir
}

/**
 * waitForState(id, ['done','failed'], 15000): vazifa holatini polling bilan kutadi (vaqtga emas, holatga ishonadi).
 * `get(id)` — joriy vazifani qaytaradi (sinxron yoki promise). Muddat tugasa oxirgi holat bilan xato tashlaydi.
 */
export function makeWaitForState(get) {
  return async function waitForState(id, states, timeoutMs = 15000) {
    const start = Date.now()
    const end = start + timeoutMs
    const tag = String(id).slice(0, 8)
    let t
    let lastKey = ''
    let lastBeat = 0
    while (Date.now() < end) {
      t = await get(id)
      if (t) ctx.task = t
      const now = Date.now()
      const key = t ? `${t.status}|${t.errorCode ?? ''}` : 'yo‘q'
      // har holat o'zgarishida va har 5 soniyada: qaysi holatda qancha kutgani ko'rinadi
      if (key !== lastKey || now - lastBeat >= 5000) {
        lastKey = key
        lastBeat = now
        const pr = t && t.progress !== null && t.progress !== undefined ? ` ${Math.round(t.progress * 100)}%` : ''
        log(`waitForState ${tag} [${states}] holat=${t ? t.status : 'yo‘q'}${pr} kutildi=${((now - start) / 1000).toFixed(1)}s/${(timeoutMs / 1000).toFixed(0)}s`)
      }
      if (t && states.includes(t.status)) {
        log(`waitForState ${tag} -> ${t.status} (${((Date.now() - start) / 1000).toFixed(1)}s)`)
        return t
      }
      await sleep(100)
    }
    throw new Error(`waitForState(${id}, [${states}], ${timeoutMs}) vaqt tugadi; oxirgi holat: ${t ? `${t.status} ${t.errorCode ?? ''} ${t.errorDetail ?? ''}` : 'vazifa yo‘q'}`)
  }
}

/**
 * `node file.mjs --repeat N`: faylni N marta ketma-ket ishga tushiradi. pass / fail / skip (kod 3) alohida sanaladi:
 * skip umumiy natijani buzmaydi, lekin ko'rinadi. Yiqilish bo'lsa chiqish kodi 1.
 */
export function maybeRepeat(file) {
  const i = process.argv.indexOf('--repeat')
  if (i < 0 || process.env.OQIM_REPEAT_CHILD) return
  const n = Number(process.argv[i + 1]) || 1
  const args = process.argv.slice(2).filter((_, k) => !(k === i - 2 || k === i - 1))
  let pass = 0
  let skipped = 0
  const fails = []
  clearProbeCache()
  for (let r = 1; r <= n; r++) {
    const res = spawnSync(process.execPath, [file, ...args], {
      env: { ...process.env, OQIM_REPEAT_CHILD: '1', OQIM_REPEAT_INDEX: String(r) },
      encoding: 'utf8',
      maxBuffer: 1 << 26
    })
    const skip = res.status === 3
    const ok = res.status === 0
    console.log(`[repeat ${r}/${n}] ${skip ? 'SKIP' : ok ? 'PASS' : 'FAIL'}`)
    if (skip) {
      skipped++
      console.log((res.stdout + res.stderr).split('\n').filter((l) => /SKIP/.test(l)).slice(0, 2).join('\n'))
    } else if (ok) pass++
    else {
      fails.push(r)
      console.log((res.stdout + res.stderr).split('\n').filter((l) => /FAIL|yiqildi|✖|Error|artefakt/.test(l)).slice(0, 10).join('\n'))
    }
  }
  const name = file.split(/[\\/]/).pop()
  const line = `${pass}/${n} o‘tdi, ${skipped} ta o‘tkazib yuborildi, ${fails.length} yiqildi${fails.length ? ' (takrorlar: ' + fails.join(', ') + ')' : ''}`
  console.log(`\n${line}`)
  if (process.env.OQIM_REPEAT_SUMMARY_FILE) appendFileSync(process.env.OQIM_REPEAT_SUMMARY_FILE, JSON.stringify({ name, n, pass, skipped, failed: fails.length, fails }) + '\n')
  process.exit(fails.length ? 1 : 0)
}

/**
 * CDP Runtime.evaluate — VAQT CHEGARASI bilan. Chegarasiz variant WebSocket javobi kelmay qolsa butun testni
 * cheksiz osib qo'yardi (test:repeat 15-takrorida aynan shunday bo'lgan). Muddat tugasa xato tashlanadi
 * (waitFor qayta urinadi, boshqa joyda test yiqiladi va artefakt yoziladi).
 */
export async function cdpEval(wsUrl, expression, timeoutMs = 20000) {
  const ws = new WebSocket(wsUrl)
  let timer
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`CDP ulanish vaqti tugadi (${timeoutMs} ms)`)), timeoutMs)
      ws.onopen = resolve
      ws.onerror = () => reject(new Error('CDP ulanish xatosi'))
    })
    const res = await new Promise((resolve, reject) => {
      clearTimeout(timer)
      timer = setTimeout(() => reject(new Error(`CDP javob vaqti tugadi (${timeoutMs} ms): ${expression.slice(0, 80)}`)), timeoutMs)
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data)
        if (d.id === 1) resolve(d)
      }
      ws.onclose = () => reject(new Error('CDP ulanish yopildi'))
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }))
    })
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? 'eval error')
    return res.result?.result?.value
  } finally {
    clearTimeout(timer)
    try { ws.close() } catch { /* ignore */ }
  }
}

/** Butun skript uchun qattiq muddat: oshsa artefakt yoziladi va jarayon 2 kod bilan tugaydi (osilib qolmaydi). */
export function startWatchdog(ms, name) {
  const t = setTimeout(async () => {
    log(`WATCHDOG: ${name} ${(ms / 60000).toFixed(0)} daqiqada tugamadi`)
    ctx.steps.failed ??= { n: NaN, name: 'watchdog', error: 'skript osilib qoldi' }
    await dumpArtifacts(`watchdog-${name}`).catch(() => undefined)
    process.exit(2)
  }, ms)
  t.unref()
}

/** server.stop() osilib qolmasligi uchun. */
export const stopWithin = (p, ms = 8000) => Promise.race([p, new Promise((r) => setTimeout(r, ms))])

// ---------- deterministik zaxira rejim ----------
// e2e-fallback / e2e-ui OS holatiga TAYANMAYDI: engineMode='js' majburlanadi va engine.json 'bloklangan' deb yoziladi.
// (Real blokni aniqlash alohida: test/e2e-probe.mjs.) userData har yurgizishda yangi vaqtinchalik papka, shuning uchun
// oxirida rejimni tiklash faqat tekshiruv uchun (e2e-fallback oxirgi testi).
export const testSettings = (extra = {}) => JSON.stringify({ lang: 'uz', fileTemplate: '{sarlavha}', engineMode: 'js', ...extra })

export function writeSimulatedEngine(userData) {
  writeFileSync(
    join(userData, 'engine.json'),
    JSON.stringify({ remuxEngine: 'js', ffmpeg: 'blocked', ffprobe: 'blocked', detail: 'majburiy js rejim (test)', checkedAt: Date.now() })
  )
}

// ---------- ffmpeg holati keshi (e2e-probe) ----------
// Bir yurgizish (test:repeat) ichida 'ok' <-> 'blocked' sakramasligi uchun birinchi o'lchov faylda saqlanadi;
// kesh yurgizish boshida o'chiriladi (repeat-runner va maybeRepeat ota jarayoni, yoki yakka e2e-probe).
export const PROBE_CACHE = join(root, 'test', '.run', 'ffmpeg-state.json')
export function clearProbeCache() {
  try { rmSync(PROBE_CACHE, { force: true }) } catch { /* yo'q */ }
}
/** ffmpeg.exe va ffprobe.exe ni bevosita ishga tushirib ko'radi: { ffmpeg, ffprobe } — 'ok' | 'blocked'. Natija keshlanadi. */
export function cachedFfmpegState(bin) {
  try {
    const c = JSON.parse(readFileSync(PROBE_CACHE, 'utf8'))
    if (c && (c.ffmpeg === 'ok' || c.ffmpeg === 'blocked') && (c.ffprobe === 'ok' || c.ffprobe === 'blocked')) return { ffmpeg: c.ffmpeg, ffprobe: c.ffprobe }
  } catch { /* kesh yo'q */ }
  const one = (n) => (spawnSync(join(bin, n), ['-version'], { timeout: 20000, windowsHide: true }).status === 0 ? 'ok' : 'blocked')
  const state = { ffmpeg: one('ffmpeg.exe'), ffprobe: one('ffprobe.exe') }
  try {
    mkdirSync(dirname(PROBE_CACHE), { recursive: true })
    writeFileSync(PROBE_CACHE, JSON.stringify({ ...state, at: Date.now() }))
  } catch { /* keshsiz ham ishlaydi */ }
  return state
}

// Umumiy test yordamchilari: holat kutish (vaqt emas), yiqilganda artefakt yozish, --repeat N.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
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
  const dir = join(ARTIFACT_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name.replace(/[^\w.-]+/g, '_').slice(0, 60)}`)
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

/** `node file.mjs --repeat N`: faylni N marta ketma-ket ishga tushiradi, N/N o'tishi shart. */
export function maybeRepeat(file) {
  const i = process.argv.indexOf('--repeat')
  if (i < 0 || process.env.OQIM_REPEAT_CHILD) return
  const n = Number(process.argv[i + 1]) || 1
  const args = process.argv.slice(2).filter((_, k) => !(k === i - 2 || k === i - 1))
  let pass = 0
  let skipped = 0
  const fails = []
  for (let r = 1; r <= n; r++) {
    const res = spawnSync(process.execPath, [file, ...args], { env: { ...process.env, OQIM_REPEAT_CHILD: '1' }, encoding: 'utf8', maxBuffer: 1 << 26 })
    const ok = res.status === 0
    // 3 — SHART BAJARILMADI (masalan OS ffmpeg'ni hozir bloklamayapti): yiqilish ham, o'tish ham emas
    const skip = res.status === 3
    console.log(`[repeat ${r}/${n}] ${skip ? 'SKIP (shart bajarilmadi)' : ok ? 'PASS' : 'FAIL'}`)
    if (skip) skipped++
    else if (ok) pass++
    else {
      fails.push(r)
      console.log((res.stdout + res.stderr).split('\n').filter((l) => /FAIL|yiqildi|✖|Error/.test(l)).slice(0, 8).join('\n'))
    }
  }
  console.log(`\n${pass}/${n} o‘tdi${skipped ? `; ${skipped} ta o‘tkazib yuborildi (shart bajarilmadi)` : ''}${fails.length ? `; yiqilganlar: ${fails.join(', ')}` : ''}`)
  process.exit(fails.length ? 1 : skipped ? 3 : 0)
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
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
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

// ---------- bloklangan ffmpeg sharti ----------
/** OQIM_SIMULATE_BLOCKED=1: bloklangan muhitni taqlid qiladi (CI'da OS bloki yo'q): engineMode=js + engine.json. */
export const SIM_BLOCKED = process.env.OQIM_SIMULATE_BLOCKED === '1'

/** Sozlamalar JSON'i; taqlid rejimida engineMode='js'. */
export const testSettings = (extra = {}) => JSON.stringify({ lang: 'uz', fileTemplate: '{sarlavha}', ...(SIM_BLOCKED ? { engineMode: 'js' } : {}), ...extra })

/** Taqlid rejimida userData/engine.json ni 'bloklangan' deb yozadi (ilova js rejimda probe qilmaydi). */
export function writeSimulatedEngine(userData) {
  if (!SIM_BLOCKED) return
  writeFileSync(
    join(userData, 'engine.json'),
    JSON.stringify({ remuxEngine: 'js', ffmpeg: 'blocked', ffprobe: 'blocked', detail: 'simulated (OQIM_SIMULATE_BLOCKED)', checkedAt: Date.now() })
  )
}

/**
 * Shart: OS ffmpeg'ni HAQIQATAN bloklaydi. Siyosat vaqti-vaqti bilan o'tkazib yuboradi; bloklamasa test ma'nosiz —
 * yiqilish emas, `shart bajarilmadi` (kod 3). Taqlid rejimida tekshirilmaydi.
 */
export function requireBlockedFfmpeg(bin) {
  if (SIM_BLOCKED) return
  const probe = spawnSync(join(bin, 'ffmpeg.exe'), ['-version'], { timeout: 20000, windowsHide: true })
  if (probe.status === 0) {
    console.log('SKIP: OS hozir ffmpeg ni bloklamayapti — "haqiqiy bloklangan ffmpeg" sharti bajarilmadi (taqlid uchun OQIM_SIMULATE_BLOCKED=1)')
    process.exit(3)
  }
}

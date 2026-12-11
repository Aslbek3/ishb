// Umumiy test yordamchilari: holat kutish (vaqt emas), yiqilganda artefakt yozish, --repeat N.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '../..')
export const ARTIFACT_DIR = join(root, 'test', '.artifacts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Oxirgi kuzatilgan vazifa + papka (artefakt uchun). */
export const ctx = { task: null, dir: null, validate: null, note: '' }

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
  writeFileSync(join(dir, 'files.json'), JSON.stringify({ outDir: ctx.dir, files, validation, note: ctx.note, ...extra }, null, 2))
  return dir
}

/**
 * waitForState(id, ['done','failed'], 15000): vazifa holatini polling bilan kutadi (vaqtga emas, holatga ishonadi).
 * `get(id)` — joriy vazifani qaytaradi (sinxron yoki promise). Muddat tugasa oxirgi holat bilan xato tashlaydi.
 */
export function makeWaitForState(get) {
  return async function waitForState(id, states, timeoutMs = 15000) {
    const end = Date.now() + timeoutMs
    let t
    while (Date.now() < end) {
      t = await get(id)
      if (t) ctx.task = t
      if (t && states.includes(t.status)) return t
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
  const fails = []
  for (let r = 1; r <= n; r++) {
    const res = spawnSync(process.execPath, [file, ...args], { env: { ...process.env, OQIM_REPEAT_CHILD: '1' }, encoding: 'utf8', maxBuffer: 1 << 26 })
    const ok = res.status === 0
    console.log(`[repeat ${r}/${n}] ${ok ? 'PASS' : 'FAIL'}`)
    if (ok) pass++
    else {
      fails.push(r)
      console.log((res.stdout + res.stderr).split('\n').filter((l) => /FAIL|yiqildi|✖|Error/.test(l)).slice(0, 8).join('\n'))
    }
  }
  console.log(`\n${pass}/${n} o‘tdi${fails.length ? `; yiqilganlar: ${fails.join(', ')}` : ''}`)
  process.exit(pass === n ? 0 : 1)
}

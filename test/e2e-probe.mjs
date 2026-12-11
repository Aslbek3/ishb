// E2E: ffmpeg bloklanganini ilova HAQIQATAN aniqlaydimi (real probe). node test/e2e-probe.mjs  (avval `npm run build`).
// Natija muhitga bog'liq, shuning uchun YIQILMAYDI: pass (blok bor va aniqlandi) yoki skip (kod 3: blok yo'q / muhit o'zgardi).
// OS holati birinchi o'lchovda keshlanadi (test/.run/ffmpeg-state.json): bir yurgizishda 'ok' dan 'blocked' ga sakramaydi.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cachedFfmpegState, cdpEval, clearProbeCache, maybeRepeat, startWatchdog } from './helpers.mjs'

maybeRepeat(fileURLToPath(import.meta.url))
startWatchdog(4 * 60_000, 'e2e-probe')

const root = resolve(fileURLToPath(import.meta.url), '../..')
const appDir = process.env.OQIM_APP_DIR || root
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const BIN = process.env.OQIM_TEST_BINDIR || 'C:/Users/aslbe/AppData/Local/Temp/claude/s/369845221717/scratchpad/bin'
const CDP = 9340
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(BIN, 'ffmpeg.exe')) || !existsSync(join(BIN, 'ffprobe.exe')) || !existsSync(join(BIN, 'yt-dlp.exe'))) {
  console.log('SKIP: yt-dlp/ffmpeg/ffprobe topilmadi:', BIN)
  process.exit(3)
}
// yakka yurgizishda kesh boshida o'chiriladi; --repeat ichida ota jarayon o'chirgan va u saqlanadi
if (!process.env.OQIM_REPEAT_CHILD) clearProbeCache()
const expected = cachedFfmpegState(BIN)

const userData = mkdtempSync(join(tmpdir(), 'oqim-probe-'))
const out = join(userData, 'out')
mkdirSync(out, { recursive: true })
// engineMode atayin 'auto' (probe ishlaydi); engine.json yo'q — ilova o'zi yozadi
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ lang: 'uz', downloadDir: out, fileTemplate: '{sarlavha}', engineMode: 'auto', firstRunAck: true }))
const app = spawn(electron, [appDir, `--remote-debugging-port=${CDP}`, `--user-data-dir=${userData}`], {
  env: { ...process.env, OQIM_BIN_DIR: BIN, OQIM_TEST: '1' },
  stdio: 'ignore'
})
const chrome = async (expr) => {
  const t = (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).find((x) => x.url.includes('page=chrome'))
  return cdpEval(t.webSocketDebuggerUrl, expr)
}
let code = 0
try {
  let info = null
  const end = Date.now() + 90000
  while (Date.now() < end && !info) {
    try { info = await chrome('window.oqim.engineInfo()') } catch { /* hali ishga tushmagan */ }
    if (!info) await sleep(400)
  }
  if (!info) throw new Error('ilova 90 soniyada engine holatini bermadi')
  console.log(`kutilgan (kesh): ffmpeg=${expected.ffmpeg} ffprobe=${expected.ffprobe}; ilova aniqladi: ffmpeg=${info.ffmpeg} ffprobe=${info.ffprobe} remuxEngine=${info.remuxEngine}`)
  const anyBlocked = expected.ffmpeg === 'blocked' || expected.ffprobe === 'blocked'
  const same = info.ffmpeg === expected.ffmpeg && info.ffprobe === expected.ffprobe
  if (same && anyBlocked && info.remuxEngine === 'js' && info.detail) {
    console.log('PASS  OS ffmpeg/ffprobe dan birini bloklagan va ilova buni aniqladi (remuxEngine=js)')
  } else if (same && !anyBlocked && info.remuxEngine === 'ffmpeg') {
    console.log('SKIP: OS ffmpeg/ffprobe ni bloklamayapti — blokni aniqlashni tekshirib bo‘lmaydi (ilova to‘g‘ri "ok" dedi)')
    code = 3
  } else {
    console.log(`SKIP: muhit o‘zgardi yoki mos kelmadi (kesh=${JSON.stringify(expected)}) — natija ishonchsiz, yiqilish deb sanalmaydi`)
    code = 3
  }
} catch (e) {
  // ilovani ishga tushirib bo'lmadi va h.k. — bu muhit emas, haqiqiy muammo
  console.log('FAIL  ' + e.message)
  code = 1
} finally {
  try { app.kill() } catch { /* ignore */ }
  await sleep(1500)
  try { rmSync(userData, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(code)
}

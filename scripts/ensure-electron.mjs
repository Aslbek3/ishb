// Electron binarini tekshiradi; yo'q bo'lsa (npm ci --ignore-scripts, tarmoq/mirror xatosi) zaxira mirror'lar bilan yuklaydi.
// Ishlatish: node scripts/ensure-electron.mjs   (npm run dev va npm run test:e2e oldidan avtomatik chaqiriladi)
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const dir = join(root, 'node_modules', 'electron')
if (!existsSync(dir)) {
  console.error('[ensure-electron] node_modules/electron yo‘q: avval `npm ci` ishlating.')
  process.exit(1)
}
const rel = process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'
const ok = () => existsSync(join(dir, 'dist', rel)) && existsSync(join(dir, 'path.txt'))
if (ok()) process.exit(0)

console.log('[ensure-electron] Electron binari topilmadi — yuklanmoqda…')
// .npmrc dagi npmmirror ba'zi tarmoqlarda (korporativ proksi, bloklash) ishlamaydi: avval GitHub, so'ng npmmirror
const mirrors = [process.env.ELECTRON_MIRROR, 'https://github.com/electron/electron/releases/download/', 'https://npmmirror.com/mirrors/electron/'].filter(Boolean)
for (const m of mirrors) {
  console.log(`[ensure-electron] mirror: ${m}`)
  const env = { ...process.env, ELECTRON_MIRROR: m }
  delete env.ELECTRON_SKIP_BINARY_DOWNLOAD
  const r = spawnSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit', env })
  if (r.status === 0 && ok()) {
    console.log('[ensure-electron] tayyor.')
    process.exit(0)
  }
}
const v = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
console.error(`[ensure-electron] Electron ${v} yuklanmadi. Tekshiring: internet/proksi; \`ELECTRON_SKIP_BINARY_DOWNLOAD\` o‘rnatilmaganmi; \`npm ci --ignore-scripts\` ishlatilmaganmi.`)
process.exit(1)

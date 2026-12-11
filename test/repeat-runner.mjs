// `npm run test:repeat`: bir marta build → out/ ni test/.run/out ga nusxalash → barcha takrorlar FAQAT nusxadan ishlaydi.
// Yurgizish davomida (20+ daqiqa) qayta build/dev o'zgarishlari natijani buzmaydi.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const run = join(root, 'test', '.run')
const N = process.env.OQIM_REPEAT_N || '20'

console.log('[test:repeat] build (bir marta)...')
const b = spawnSync('npm run build', { cwd: root, shell: true, stdio: 'inherit' })
if (b.status !== 0) {
  console.error('[test:repeat] build muvaffaqiyatsiz')
  process.exit(1)
}
rmSync(run, { recursive: true, force: true })
mkdirSync(run, { recursive: true })
cpSync(join(root, 'out'), join(run, 'out'), { recursive: true })
// Electron shu papkani ilova sifatida ochadi; node_modules yuqoridagi loyiha papkasidan topiladi
writeFileSync(join(run, 'package.json'), JSON.stringify({ name: 'oqim-run', version: '0.0.0', main: 'out/main/index.js' }))
if (!existsSync(join(run, 'out', 'main', 'index.js'))) {
  console.error('[test:repeat] nusxa to‘liq emas')
  process.exit(1)
}
console.log(`[test:repeat] ishchi nusxa: ${run}`)

const env = { ...process.env, OQIM_APP_DIR: run }
let bad = 0
let skipped = 0
for (const script of ['test/e2e-fallback.mjs', 'test/fallback.test.mjs']) {
  console.log(`\n[test:repeat] ${script} --repeat ${N}`)
  const r = spawnSync(process.execPath, [join(root, script), '--repeat', N], { cwd: root, env, stdio: 'inherit' })
  if (r.status === 3) skipped++
  else if (r.status !== 0) bad++
}
console.log(bad ? '\n[test:repeat] YIQILISH BOR' : skipped ? '\n[test:repeat] o‘tkazib yuborilganlar bor (shart bajarilmadi) — to‘liq natija emas' : '\n[test:repeat] hammasi o‘tdi')
process.exit(bad ? 1 : skipped ? 3 : 0)

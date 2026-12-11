// Soxta yt-dlp (testlar uchun): `node test/ytdlp-stub.mjs <yt-dlp argumentlari>`.
// STUB_DIR — yozuvlar papkasi (calls.jsonl). Xatti-harakat URL'dagi so'zga bog'liq: drm / unsupported / login / boom / slow / list.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const args = process.argv.slice(2)
const url = args[args.length - 1]
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
const cookiePath = val('--cookies')
const rec = {
  args,
  cookiePath,
  cookieExists: cookiePath ? existsSync(cookiePath) : null,
  cookieText: cookiePath && existsSync(cookiePath) ? readFileSync(cookiePath, 'utf8') : null
}
if (process.env.STUB_DIR) {
  mkdirSync(process.env.STUB_DIR, { recursive: true })
  appendFileSync(`${process.env.STUB_DIR}/calls.jsonl`, JSON.stringify(rec) + '\n')
}
const sep = process.env.STUB_ASCII ? '|' : '│'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function fail(lines) { for (const l of lines) process.stderr.write(l + '\n'); process.exit(1) }

if (args.includes('--flat-playlist')) {
  console.log(url.includes('list=') ? 'PL|PL123|Mening ro‘yxatim|3' : 'PL|NA|NA|NA')
  process.exit(0)
}

if (/unsupported/.test(url)) fail([`ERROR: Unsupported URL: ${url}`])
if (/drm/.test(url)) fail(['[generic] extracting', 'ERROR: [generic] This video is DRM protected'])
if (/login/.test(url)) fail(["ERROR: [youtube] abc123: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies"])
if (/boom/.test(url)) fail(['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'ERROR: something exploded'])

if (args.includes('-F')) {
  const row = (l, m, r) => `${l} ${sep} ${m} ${sep} ${r}`
  console.log('[info] Available formats for abc123:')
  console.log(row('ID      EXT   RESOLUTION FPS CH', '  FILESIZE   TBR PROTO', 'VCODEC          VBR ACODEC      ABR ASR MORE INFO'))
  console.log('-'.repeat(110))
  console.log(row('sb0     mhtml 48x27        1   ', '                  mhtml', 'images                                  storyboard'))
  console.log(row('139     m4a   audio only      2', '  1.23MiB   49k https', 'audio only          mp4a.40.5   49k 22k low, m4a_dash'))
  console.log(row('137     mp4   1920x1080   25   ', ' 50.11MiB 2000k https', 'avc1.640028    2000k video only          1080p, mp4_dash'))
  console.log(row('18      mp4   640x360     25  2', '≈ 8.01MiB  300k https', 'avc1.42001E         mp4a.40.2       44k [en] 360p'))
  process.exit(0)
}

// yuklash
const tmpl = val('-o').replace(/%%/g, '%')
const items = args.includes('--yes-playlist') ? 2 : 1
const out = (s) => process.stdout.write(s + '\n')
for (let i = 1; i <= items; i++) {
  if (items > 1) out(`[download] Downloading item ${i} of ${items}`)
  const file = tmpl.replace('%(playlist_index)02d', String(i).padStart(2, '0')).replace('%(title)s', 'Clip').replace('%(ext)s', 'mp4')
  mkdirSync(dirname(file), { recursive: true })
  out(`[download] Destination: ${file}`)
  out('[download]   0.0% of 240.00MiB at Unknown B/s ETA Unknown')
  await sleep(250)
  out('[download]  12.3% of 240.00MiB at 3.20MiB/s ETA 00:65')
  await sleep(250)
  if (/slow/.test(url)) { writeFileSync(file + '.part', 'x'); await sleep(30000) }
  out('[download]  55.0% of ~240.00MiB at 3.20MiB/s ETA 00:30')
  await sleep(250)
  writeFileSync(file, Buffer.alloc(2048, 7))
  out('[download] 100% of 240.00MiB in 00:00:07 at 3.20MiB/s')
}
process.exit(0)

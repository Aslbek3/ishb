// yt-dlp sahifa zaxirasi: cookie eksporti, format jadvali, xato xaritasi, yuklash (soxta yt-dlp bilan).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const STUB = join(root, 'test', 'ytdlp-stub.mjs')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let work, ck, parse, job, flowMod, queueMod, ErrorCode
before(() => {
  work = mkdtempSync(join(tmpdir(), 'oqim-yt-'))
  // loyiha ichida: queue.ts (mux.js va h.k.) node_modules'ni topa olishi uchun
  const outDir = join(root, '.test-build-ytdlp')
  rmSync(outDir, { recursive: true, force: true })
  const program = ts.createProgram(
    [join(root, 'src/main/ytdlp/cookies.ts'), join(root, 'src/main/ytdlp/parse.ts'), join(root, 'src/main/ytdlp/pageJob.ts'), join(root, 'src/main/ytdlp/flow.ts'), join(root, 'src/main/download/queue.ts'), join(root, 'src/shared/errors.ts')],
    { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'), skipLibCheck: true, noEmitOnError: false, types: ['node'], esModuleInterop: true }
  )
  program.emit()
  const req = createRequire(import.meta.url)
  ck = req(join(outDir, 'main/ytdlp/cookies.js'))
  parse = req(join(outDir, 'main/ytdlp/parse.js'))
  job = req(join(outDir, 'main/ytdlp/pageJob.js'))
  flowMod = req(join(outDir, 'main/ytdlp/flow.js'))
  queueMod = req(join(outDir, 'main/download/queue.js'))
  ErrorCode = req(join(outDir, 'shared/errors.js')).ErrorCode
})
after(() => {
  rmSync(work, { recursive: true, force: true })
  rmSync(join(root, '.test-build-ytdlp'), { recursive: true, force: true })
})

/** Har test o'z papkasida ishlaydi; STUB_DIR orqali yt-dlp chaqiruvlari yoziladi. */
function env(name, cookies = []) {
  const dir = join(work, name)
  mkdirSync(dir, { recursive: true })
  const stubDir = join(dir, 'stub')
  const spawnFn = (args) =>
    spawn(process.execPath, [STUB, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, STUB_DIR: stubDir } })
  return {
    dir,
    stubDir,
    tmpDir: join(dir, 'tmp'),
    logDir: join(dir, 'logs'),
    spawn: spawnFn,
    getCookies: async () => cookies,
    calls: () => (existsSync(join(stubDir, 'calls.jsonl')) ? readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  }
}

const REQ = { url: 'https://www.example.com/watch/1', headers: { Referer: 'https://www.example.com/watch/1', 'User-Agent': 'UA/1', Origin: 'https://www.example.com' } }
const C = (over) => ({ name: 'sid', value: 'abc', domain: '.example.com', path: '/', secure: true, httpOnly: false, expirationDate: 2000000000, ...over })

// ---------- eTLD+1 ----------

test('registrableDomain: oddiy, subdomen, ikki bo‘lakli suffiks, IP, localhost', () => {
  const r = ck.registrableDomain
  assert.equal(r('www.example.com'), 'example.com')
  assert.equal(r('a.b.cdn.example.com'), 'example.com')
  assert.equal(r('example.com'), 'example.com')
  assert.equal(r('news.bbc.co.uk'), 'bbc.co.uk')
  assert.equal(r('shop.example.com.au'), 'example.com.au')
  assert.equal(r('video.kun.uz'), 'kun.uz')
  assert.equal(r('127.0.0.1'), '127.0.0.1')
  assert.equal(r('localhost'), 'localhost')
  assert.equal(r('WWW.Example.COM.'), 'example.com')
})

// ---------- cookie eksporti ----------

test('collectCookies: faqat sahifaning eTLD+1 domeni va subdomenlari (boshqa saytlar chiqarib tashlanadi)', async () => {
  let asked
  const ses = {
    cookies: {
      get: async (f) => {
        asked = f
        return [
          C({ name: 'root', domain: '.example.com' }),
          C({ name: 'host', domain: 'www.example.com' }),
          C({ name: 'cdn', domain: 'cdn.example.com' }),
          C({ name: 'http', domain: '.example.com', httpOnly: true }),
          C({ name: 'evil', domain: '.evilexample.com' }),
          C({ name: 'other', domain: '.example.org' }),
          C({ name: 'dup', domain: '.example.com' }),
          C({ name: 'dup', domain: '.example.com' })
        ]
      }
    }
  }
  const got = await ck.collectCookies(ses, 'https://video.example.com/a')
  assert.equal(asked.domain, 'example.com')
  assert.deepEqual(got.map((c) => c.name).sort(), ['cdn', 'dup', 'host', 'http', 'root'])
  assert.deepEqual(await ck.collectCookies(ses, 'not a url'), [])
})

test('toNetscape: format (7 maydon, HttpOnly prefiks, sessiya=0, secure, subdomen bayrog‘i)', () => {
  const text = ck.toNetscape([
    C({ name: 'a', value: '1', domain: '.example.com', secure: true, httpOnly: true, expirationDate: 1900000000.7 }),
    C({ name: 'b', value: '2', domain: 'www.example.com', secure: false, session: true, expirationDate: undefined, path: '/x' }),
    C({ name: 'bad', value: 'has\ttab' }),
    C({ name: 'nl', value: 'x\ny' })
  ])
  const lines = text.trimEnd().split('\n')
  assert.equal(lines[0], '# Netscape HTTP Cookie File')
  const rows = lines.filter((l) => !l.startsWith('# '))
  assert.equal(rows.length, 2, 'tab/yangi qator bor cookie tashlab ketiladi')
  assert.deepEqual(rows[0].split('\t'), ['#HttpOnly_.example.com', 'TRUE', '/', 'TRUE', '1900000000', 'a', '1'])
  assert.deepEqual(rows[1].split('\t'), ['www.example.com', 'FALSE', '/x', 'FALSE', '0', 'b', '2'])
  assert.ok(text.endsWith('\n'))
})

test('writeCookieFile: userData/tmp/cookies-<jobId>.txt, huquq 0600, remove() o‘chiradi', async () => {
  const dir = join(work, 'ck1', 'tmp')
  const f = await ck.writeCookieFile(dir, 'job-1', [C()])
  assert.equal(f.path, join(dir, 'cookies-job-1.txt'))
  assert.ok(existsSync(f.path))
  assert.match(readFileSync(f.path, 'utf8'), /^# Netscape HTTP Cookie File/)
  if (process.platform !== 'win32') assert.equal(statSync(f.path).mode & 0o777, 0o600)
  await f.remove()
  assert.ok(!existsSync(f.path))
  await f.remove() // qayta chaqirish xavfsiz
  await assert.rejects(ck.writeCookieFile(dir, '../evil', []), /bad job id/)
})

// ---------- formatlar jadvali ----------

const TABLE = (sep) => `[info] Available formats for abc123:
ID      EXT   RESOLUTION FPS CH ${sep}   FILESIZE   TBR PROTO ${sep} VCODEC          VBR ACODEC      ABR ASR MORE INFO
--------------------------------------------------------------------------------------------------
sb0     mhtml 48x27        1    ${sep}                  mhtml ${sep} images                                  storyboard
139     m4a   audio only      2 ${sep}   1.23MiB   49k https ${sep} audio only          mp4a.40.5   49k 22k low, m4a_dash
137     mp4   1920x1080   25    ${sep}  50.11MiB 2000k https ${sep} avc1.640028    2000k video only          1080p, mp4_dash
18      mp4   640x360     25  2 ${sep} ≈ 8.01MiB  300k https ${sep} avc1.42001E         mp4a.40.2       44k [en] 360p
`

for (const sep of ['│', '|']) {
  test(`parseFormats (${sep}): id, ext, balandlik, kodek, hajm, izoh; storyboard tashlanadi`, () => {
    const f = parse.parseFormats(TABLE(sep))
    assert.deepEqual(f.map((x) => x.id), ['139', '137', '18'])
    const [a, v, b] = f
    assert.equal(a.audioOnly, true)
    assert.equal(a.height, null)
    assert.equal(a.acodec, 'mp4a.40.5')
    assert.equal(a.bytes, Math.round(1.23 * 1024 * 1024))
    assert.equal(a.approx, false)
    assert.equal(a.note, 'low, m4a_dash')
    assert.equal(v.videoOnly, true)
    assert.equal(v.height, 1080)
    assert.equal(v.resolution, '1920x1080')
    assert.equal(v.fps, 25)
    assert.equal(v.vcodec, 'avc1.640028')
    assert.equal(v.acodec, null)
    assert.equal(v.bytes, Math.round(50.11 * 1024 * 1024))
    assert.equal(v.note, '1080p, mp4_dash')
    assert.equal(b.videoOnly, false)
    assert.equal(b.audioOnly, false)
    assert.equal(b.height, 360)
    assert.equal(b.vcodec, 'avc1.42001E')
    assert.equal(b.acodec, 'mp4a.40.2')
    assert.equal(b.approx, true)
    assert.equal(b.bytes, Math.round(8.01 * 1024 * 1024))
    assert.equal(b.ext, 'mp4')
  })
}

test('parseFormats: haqiqiy yt-dlp chiqishi (generic, faqat ID/EXT/RESOLUTION | PROTO | VCODEC ACODEC ustunlari)', () => {
  const real = [
    '[generic] Extracting URL: http://127.0.0.1:1/og.html',
    '[info] Available formats for v:',
    'ID EXT RESOLUTION | PROTO | VCODEC  ACODEC',
    '-------------------------------------------',
    '0  mp4 unknown    | http  | unknown unknown',
    ''
  ].join('\n')
  const f = parse.parseFormats(real)
  assert.equal(f.length, 1)
  assert.equal(f[0].id, '0')
  assert.equal(f[0].ext, 'mp4')
  assert.equal(f[0].height, null)
  assert.equal(f[0].vcodec, null)
  assert.equal(f[0].acodec, null)
  assert.equal(f[0].note, '', 'MORE INFO ustuni yo‘q — izoh bo‘sh')
  assert.equal(f[0].videoOnly, false)
  assert.equal(f[0].audioOnly, false)
})

test('parseFormats: jadval bo‘lmasa bo‘sh ro‘yxat', () => {
  assert.deepEqual(parse.parseFormats('ERROR: nothing\n'), [])
})

test('parseProgress / parsePlaylistItem', () => {
  const p = parse.parseProgress('[download]  12.3% of 240.00MiB at 3.2MiB/s ETA 00:10')
  assert.equal(p.percent, 12.3)
  assert.equal(p.total, 240 * 1024 * 1024)
  assert.equal(p.speed, Math.round(3.2 * 1024 * 1024))
  assert.equal(parse.parseProgress('[download]  55.0% of ~ 10.00KiB at Unknown B/s ETA Unknown').speed, null)
  assert.equal(parse.parseProgress('[download] Destination: x.mp4'), null)
  assert.deepEqual(parse.parsePlaylistItem('[download] Downloading item 3 of 10'), { index: 3, of: 10 })
})

// ---------- xatolarni xaritalash ----------

test('mapYtdlpError: DRM / Unsupported URL / login / qolgani', () => {
  const m = parse.mapYtdlpError
  assert.equal(m('ERROR: [x] This video is DRM protected').code, ErrorCode.DRM_PROTECTED)
  assert.equal(m('ERROR: [youtube] x: protected by DRM').code, ErrorCode.DRM_PROTECTED)
  assert.equal(m('ERROR: Unsupported URL: https://a.b/c').code, ErrorCode.SITE_UNSUPPORTED)
  assert.equal(m("ERROR: [youtube] abc: Sign in to confirm you're not a bot").code, ErrorCode.LOGIN_REQUIRED)
  assert.equal(m('ERROR: [site] login required').code, ErrorCode.LOGIN_REQUIRED)
  assert.equal(m('ERROR: unable to download video data: HTTP Error 403: Forbidden').code, ErrorCode.LOGIN_REQUIRED)
  assert.equal(m('ERROR: HTTP Error 401: Unauthorized').code, ErrorCode.LOGIN_REQUIRED)
  const other = m('a\nb\nc\nd\ne\nf\ng\nERROR: boom')
  assert.equal(other.code, ErrorCode.YTDLP_FAIL)
  assert.equal(other.detail.split('\n').length, 5, 'oxirgi 5 qator')
  assert.ok(other.detail.endsWith('ERROR: boom'))
})

// ---------- formatSelector / headerArgs ----------

test('formatSelector: eng yaxshi mp4 (ffmpeg bor/yo‘q), video-only birlashtiriladi, noto‘g‘ri id rad etiladi', () => {
  assert.match(job.formatSelector(null, true), /^bv\*\[ext=mp4\]\+ba\[ext=m4a\]/)
  assert.equal(job.formatSelector('best-mp4', false), 'b[ext=mp4]/b')
  assert.equal(job.formatSelector('137', true, true), '137+ba/137')
  assert.equal(job.formatSelector('137', false, true), '137')
  assert.equal(job.formatSelector('18', true, false), '18')
  assert.throws(() => job.formatSelector('1;rm -rf', true), /bad format id/)
})

test('headerArgs: Referer/User-Agent/Origin, Cookie o‘tkazilmaydi', () => {
  const a = job.headerArgs({ Referer: 'https://x/', 'User-Agent': 'UA', Origin: 'https://x', Cookie: 'sid=1', Range: 'bytes=0-', 'Sec-Fetch-Site': 'same-origin' })
  assert.deepEqual(a, ['--referer', 'https://x/', '--user-agent', 'UA', '--add-header', 'Origin:https://x', '--add-header', 'Sec-Fetch-Site:same-origin'])
})

// ---------- formatlar ro'yxati (soxta yt-dlp) ----------

test('listPageFormats: -F + pleylist aniqlash; cookie fayli ro‘yxat paytida bor, keyin o‘chadi', async () => {
  const e = env('list1', [C()])
  const l = await job.listPageFormats({ ...e, req: REQ })
  assert.deepEqual(l.formats.map((x) => x.id), ['139', '137', '18'])
  assert.equal(l.playlist, null)
  const calls = e.calls()
  const f = calls.find((c) => c.args.includes('-F'))
  assert.ok(f.args.includes('--no-playlist'))
  assert.equal(f.cookieExists, true)
  assert.match(f.cookieText, /example\.com/)
  assert.equal(readdirSync(e.tmpDir).length, 0, 'cookie fayli o‘chirilgan')
  const pl = await job.listPageFormats({ ...e, req: { ...REQ, url: 'https://www.example.com/watch?v=1&list=PL123' } })
  assert.deepEqual(pl.playlist, { title: 'Mening ro‘yxatim', count: 3 })
})

test('listPageFormats: xatolar kodga o‘tadi, cookie o‘chadi', async () => {
  for (const [word, code] of [['login', ErrorCode.LOGIN_REQUIRED], ['drm', ErrorCode.DRM_PROTECTED], ['unsupported', ErrorCode.SITE_UNSUPPORTED], ['boom', ErrorCode.YTDLP_FAIL]]) {
    const e = env(`list-${word}`, [C()])
    await assert.rejects(job.listPageFormats({ ...e, req: { ...REQ, url: `https://www.example.com/${word}` } }), (err) => err.code === code)
    assert.equal(readdirSync(e.tmpDir).length, 0, `${word}: cookie o‘chirilgan`)
  }
})

// ---------- yuklash ----------

const run = (e, over = {}) => {
  const ac = new AbortController()
  const progress = []
  const p = job.runPageJob({
    ...e,
    req: REQ,
    jobId: over.jobId ?? 'task-1',
    selector: over.selector ?? job.formatSelector(null, false),
    playlist: !!over.playlist,
    canMerge: !!over.canMerge,
    outBase: over.outBase ?? join(e.dir, 'out', 'Video'),
    signal: ac.signal,
    onProgress: (x) => progress.push(x),
    ...over.extra
  })
  return { p, ac, progress }
}

test('runPageJob: argumentlar, cookie fayli yuklash vaqtida bor va tugagach o‘chadi, progress parse qilinadi', async () => {
  const e = env('dl1', [C(), C({ name: 'tok', value: 'zzz', httpOnly: true })])
  const { p, progress } = run(e)
  const res = await p
  assert.equal(res.isFolder, false)
  assert.equal(res.file, join(e.dir, 'out', 'Video.mp4'))
  assert.ok(statSync(res.file).size > 0)
  const c = e.calls()[0]
  for (const flag of ['--cookies', '--referer', '--user-agent', '--add-header', '-o', '--newline', '--no-playlist', '-f']) {
    assert.ok(c.args.includes(flag), flag)
  }
  assert.ok(c.args.includes('Origin:https://www.example.com'))
  assert.ok(!c.args.includes('--yes-playlist'))
  assert.ok(!c.args.includes('--no-progress-table'), 'bu flag yt-dlp da yo‘q — xato beradi')
  assert.equal(c.cookiePath, join(e.tmpDir, 'cookies-task-1.txt'))
  assert.equal(c.cookieExists, true, 'yt-dlp ishlayotganda cookie fayli bor')
  assert.match(c.cookieText, /#HttpOnly_\.example\.com\tTRUE\t\/\tTRUE\t2000000000\ttok\tzzz/)
  assert.ok(!existsSync(c.cookiePath), 'tugagach o‘chirilgan')
  assert.ok(progress.some((x) => Math.abs(x.progress - 0.123) < 1e-6), '12.3% parse qilindi')
  assert.ok(progress.every((x, i, a) => i === 0 || x.progress >= a[i - 1].progress), 'foiz pasaymaydi')
  assert.equal(progress.at(-1).progress, 1)
})

test('runPageJob: canMerge bo‘lsa --merge-output-format va --ffmpeg-location beriladi', async () => {
  const e = env('dl-merge', [])
  await run(e, { canMerge: true, selector: job.formatSelector('137', true, true), extra: { ffmpegDir: join(e.dir, 'bin') } }).p
  const c = e.calls()[0]
  assert.ok(c.args.includes('--merge-output-format'))
  assert.equal(c.args[c.args.indexOf('--ffmpeg-location') + 1], join(e.dir, 'bin'))
  assert.equal(c.args[c.args.indexOf('-f') + 1], '137+ba/137')
  assert.equal(c.cookiePath, null, 'cookie bo‘lmasa --cookies berilmaydi')
  assert.ok(!c.args.includes('--cookies'))
})

test('runPageJob: pleylist rejimi (--yes-playlist, %(playlist_index)02d, papka)', async () => {
  const e = env('dl-pl', [C()])
  const { p, progress } = run(e, { playlist: true, outBase: join(e.dir, 'out', 'Mening ro‘yxatim') })
  const res = await p
  const c = e.calls()[0]
  assert.equal(res.isFolder, true)
  assert.ok(c.args.includes('--yes-playlist'))
  assert.ok(!c.args.includes('--no-playlist'))
  assert.match(c.args[c.args.indexOf('-o') + 1], /%\(playlist_index\)02d/)
  assert.deepEqual(readdirSync(res.file).sort(), ['01 - Clip.mp4', '02 - Clip.mp4'])
  assert.ok(progress.some((x) => x.progress > 0.5 && x.progress < 1), 'umumiy progress elementlar bo‘yicha')
  assert.ok(!existsSync(c.cookiePath))
})

test('runPageJob: xatolar kodlanadi (DRM / SITE_UNSUPPORTED / LOGIN_REQUIRED / YTDLP_FAIL) va cookie har holda o‘chadi', async () => {
  const table = [['drm', ErrorCode.DRM_PROTECTED], ['unsupported', ErrorCode.SITE_UNSUPPORTED], ['login', ErrorCode.LOGIN_REQUIRED], ['boom', ErrorCode.YTDLP_FAIL]]
  for (const [word, code] of table) {
    const e = env(`dl-err-${word}`, [C()])
    const { p } = run(e, { jobId: `t-${word}`, extra: { req: { ...REQ, url: `https://www.example.com/${word}` } } })
    await assert.rejects(p, (err) => {
      assert.equal(err.code, code, word)
      return true
    })
    assert.ok(!existsSync(join(e.tmpDir, `cookies-t-${word}.txt`)), `${word}: cookie o‘chirilgan`)
  }
  // YTDLP_FAIL: oxirgi 5 qator xabarda, to'liq chiqish faylda
  const e = env('dl-err-detail', [C()])
  const { p } = run(e, { jobId: 'detail', extra: { req: { ...REQ, url: 'https://www.example.com/boom' } } })
  await assert.rejects(p, (err) => {
    assert.equal(err.code, ErrorCode.YTDLP_FAIL)
    assert.equal(err.message.split('\n').length, 5)
    assert.ok(err.message.includes('ERROR: something exploded'))
    assert.ok(!err.message.includes('line 1'), 'eski qatorlar xabarda yo‘q')
    assert.ok(err.logFile && existsSync(err.logFile))
    assert.ok(readFileSync(err.logFile, 'utf8').includes('line 1'), 'to‘liq chiqish faylga yozilgan')
    return true
  })
})

test('runPageJob: bekor qilinganda cookie va qoldiqlar o‘chadi', async () => {
  const e = env('dl-cancel', [C()])
  const { p, ac } = run(e, { jobId: 'cancel-1', extra: { req: { ...REQ, url: 'https://www.example.com/slow' } } })
  const cookie = join(e.tmpDir, 'cookies-cancel-1.txt')
  for (let i = 0; i < 100 && !existsSync(join(e.dir, 'out', 'Video.mp4.part')); i++) await sleep(100)
  assert.ok(existsSync(cookie), 'ishlayotganda cookie fayli bor')
  ac.abort()
  await assert.rejects(p, (err) => err.name === 'AbortError')
  assert.ok(!existsSync(cookie), 'bekor qilinganda cookie o‘chirilgan')
  assert.ok(!existsSync(join(e.dir, 'out', 'Video.mp4.part')), 'qoldiq .part o‘chirilgan')
})

test('runPageJob: pauza (cleanupOnAbort=false) — .part saqlanadi, cookie baribir o‘chadi', async () => {
  const e = env('dl-pause', [C()])
  const { p, ac } = run(e, { jobId: 'pause-1', extra: { req: { ...REQ, url: 'https://www.example.com/slow' }, cleanupOnAbort: () => false } })
  for (let i = 0; i < 100 && !existsSync(join(e.dir, 'out', 'Video.mp4.part')); i++) await sleep(100)
  ac.abort()
  await assert.rejects(p)
  assert.ok(existsSync(join(e.dir, 'out', 'Video.mp4.part')), '.part davom ettirish uchun qoladi')
  assert.ok(!existsSync(join(e.tmpDir, 'cookies-pause-1.txt')))
})

test('parallel vazifalar: har biri o‘z cookie faylini oladi', async () => {
  const e = env('dl-par', [C()])
  const a = run(e, { jobId: 'par-a', outBase: join(e.dir, 'out', 'A') })
  const b = run(e, { jobId: 'par-b', outBase: join(e.dir, 'out', 'B') })
  await Promise.all([a.p, b.p])
  const paths = e.calls().map((c) => c.cookiePath)
  assert.equal(new Set(paths).size, 2)
  assert.deepEqual(paths.map((x) => x.split(/[\\/]/).pop()).sort(), ['cookies-par-a.txt', 'cookies-par-b.txt'])
  assert.equal(readdirSync(e.tmpDir).length, 0)
})

// ---------- sarlavhalar, eski cookie fayllari, oqim (flow) ----------

test('buildPageHeaders: Referer/UA/Origin + ushlangan sarlavhalar (cookie/authorization/range o‘tkazilmaydi)', () => {
  const h = flowMod.buildPageHeaders('https://www.example.com/v/1?x=2', 'UA/9', [
    { Cookie: 'sid=1', Range: 'bytes=0-', 'Accept-Language': 'uz', Authorization: 'Bearer x', 'Sec-Fetch-Site': 'same-site', 'user-agent': 'OTHER', Referer: 'https://elsewhere/' },
    { 'Accept-Language': 'ru', 'X-Token': 't' }
  ])
  assert.equal(h.Referer, 'https://www.example.com/v/1?x=2')
  assert.equal(h['User-Agent'], 'UA/9')
  assert.equal(h.Origin, 'https://www.example.com')
  assert.equal(h['Accept-Language'], 'uz')
  assert.equal(h['Sec-Fetch-Site'], 'same-site')
  assert.equal(h['X-Token'], 't')
  for (const bad of ['Cookie', 'Range', 'Authorization']) assert.ok(!(bad in h), bad)
})

test('cleanStaleCookiesSync: faqat cookies-*.txt o‘chadi', async () => {
  const dir = join(work, 'stale')
  mkdirSync(dir, { recursive: true })
  for (const n of ['cookies-a.txt', 'cookies-b-2.txt', 'keep.txt', 'cookies-x.json']) await import('node:fs').then((fs) => fs.writeFileSync(join(dir, n), 'x'))
  assert.equal(ck.cleanStaleCookiesSync(dir), 2)
  assert.deepEqual(readdirSync(dir).sort(), ['cookies-x.json', 'keep.txt'])
  assert.equal(ck.cleanStaleCookiesSync(join(work, 'no-such-dir')), 0)
})

function makeFlow({ canMerge = true, url = 'https://www.example.com/watch/1', tabUrl } = {}) {
  const shown = []
  const added = []
  let hidden = 0
  const e = env('flow-' + Math.random().toString(36).slice(2, 7), [C()])
  const flow = new flowMod.YtdlpFlow({
    show: (m) => shown.push(m),
    hide: () => hidden++,
    tabInfo: (id) => (id === 1 ? { title: 'Sahifa', url: tabUrl ?? url } : null),
    captured: () => [{ 'Accept-Language': 'uz' }],
    userAgent: () => 'UA/1',
    bins: async () => ({ ytdlp: 'x', ffmpeg: join(e.dir, 'bin', 'ffmpeg.exe'), ffprobe: 'y' }),
    env: () => ({ spawn: e.spawn, getCookies: e.getCookies, tmpDir: e.tmpDir, logDir: e.logDir }),
    canMerge: () => canMerge,
    add: (req) => { added.push(req); return { id: 't1', ...req } }
  })
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await sleep(50); assert.ok(fn(), 'kutilgan holat kelmadi') }
  return { flow, shown, added, hidden: () => hidden, until, e }
}

test('flow: ochilganda loading, keyin ready; start() page vazifasini quradi (selector, sarlavhalar)', async () => {
  const f = makeFlow()
  assert.equal(f.flow.open(1), true)
  assert.equal(f.shown[0].state.phase, 'loading')
  await f.until(() => f.shown.length >= 2)
  const st = f.shown[1].state
  assert.equal(st.phase, 'ready')
  assert.equal(st.canMerge, true)
  assert.deepEqual(st.listing.formats.map((x) => x.id), ['139', '137', '18'])
  const task = f.flow.start({ tabId: 1, formatId: '137', playlist: false })
  assert.ok(task)
  const req = f.added[0]
  assert.equal(req.kind, 'page')
  assert.equal(req.source, 'ytdlp')
  assert.equal(req.url, 'https://www.example.com/watch/1')
  assert.equal(req.quality.formatId, '137+ba/137')
  assert.equal(req.quality.height, 1080)
  assert.equal(req.quality.playlist, false)
  assert.equal(req.headers.Origin, 'https://www.example.com')
  assert.equal(req.headers['Accept-Language'], 'uz')
  assert.equal(f.hidden(), 1)
  // standart variant: eng yaxshi mp4
  const f2 = makeFlow()
  f2.flow.open(1)
  await f2.until(() => f2.shown.length >= 2)
  f2.flow.start({ tabId: 1, formatId: 'best-mp4', playlist: false })
  assert.match(f2.added[0].quality.formatId, /^bv\*\[ext=mp4\]/)
})

test('flow: ffmpeg yo‘q bo‘lsa video-only rad etiladi; noma‘lum format va pleylist belgisisiz playlist=true rad/yumshatiladi', async () => {
  const f = makeFlow({ canMerge: false })
  f.flow.open(1)
  await f.until(() => f.shown.length >= 2)
  assert.equal(f.flow.start({ tabId: 1, formatId: '137', playlist: false }), null, 'video-only + ffmpeg yo‘q')
  assert.equal(f.flow.start({ tabId: 1, formatId: 'nope', playlist: false }), null)
  assert.equal(f.flow.start({ tabId: 2, formatId: '18', playlist: false }), null, 'boshqa tab')
  assert.ok(f.flow.start({ tabId: 1, formatId: '18', playlist: true }))
  assert.equal(f.added[0].quality.playlist, false, 'pleylist aniqlanmagan sahifada playlist=false')
  assert.equal(f.added[0].quality.formatId, '18')
})

test('flow: pleylist aniqlansa playlist=true o‘tadi', async () => {
  const f = makeFlow({ url: 'https://www.example.com/watch?v=1&list=PL123' })
  f.flow.open(1)
  await f.until(() => f.shown.length >= 2)
  assert.equal(f.shown[1].state.listing.playlist.count, 3)
  f.flow.start({ tabId: 1, formatId: 'best-mp4', playlist: true })
  assert.equal(f.added[0].quality.playlist, true)
  assert.equal(f.added[0].title, 'Mening ro‘yxatim')
})

test('flow: xato holati modalga kod bilan keladi (LOGIN_REQUIRED); ichki/bo‘sh sahifa ochilmaydi', async () => {
  const f = makeFlow({ url: 'https://www.example.com/login' })
  f.flow.open(1)
  await f.until(() => f.shown.length >= 2)
  assert.equal(f.shown[1].state.phase, 'error')
  assert.equal(f.shown[1].state.code, ErrorCode.LOGIN_REQUIRED)
  assert.equal(f.flow.siteUrl(), 'https://www.example.com')
  const g = makeFlow({ tabUrl: 'oqim://downloads' })
  assert.equal(g.flow.open(1), false)
  assert.equal(g.flow.open(99), false)
  assert.equal(g.shown.length, 0)
})

// ---------- navbat bilan integratsiya (kind: 'page') ----------

function makeQueue(name, settingsOver = {}, engine = null) {
  const e = env(name, [C()])
  const dir = join(e.dir, 'dl')
  const q = new queueMod.DownloadQueue({
    file: join(e.dir, 'downloads.json'),
    getSettings: () => ({ lang: 'uz', downloadDir: dir, fileTemplate: '{sarlavha}', engineMode: 'auto', firstRunAck: true, ...settingsOver }),
    defaultDir: () => dir,
    ensureBins: async () => ({ ytdlp: 'x', ffmpeg: join(e.dir, 'bin', 'ffmpeg.exe'), ffprobe: 'y' }),
    engine: () => engine,
    pageEnv: () => ({ spawn: e.spawn, getCookies: e.getCookies, tmpDir: e.tmpDir, logDir: e.logDir })
  })
  const done = (id, ms = 15000) => new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout: ' + JSON.stringify(q.get(id)))), ms)
    q.on('progress', (ev) => { if (ev.id === id && ['done', 'failed', 'cancelled', 'paused'].includes(ev.status)) { clearTimeout(to); resolve(q.get(id)) } })
  })
  return { q, e, dir, done }
}

const pageReq = (url, quality = {}) => ({ tabId: 1, source: 'ytdlp', url, headers: REQ.headers, kind: 'page', quality: { height: null, bandwidth: null, formatId: 'b[ext=mp4]/b', playlist: false, ...quality }, title: 'Sahifa videosi', pageUrl: url })

test('navbat: kind page → yt-dlp, fayl tayyor, cookie o‘chgan', async () => {
  const { q, e, done } = makeQueue('q-ok', {}, { remuxEngine: 'js', ffmpeg: 'blocked', ffprobe: 'blocked', detail: null, checkedAt: 0 })
  const task = q.add(pageReq('https://www.example.com/watch/1'))
  const fin = await done(task.id)
  assert.equal(fin.status, 'done', JSON.stringify(fin))
  assert.ok(fin.outputPath.endsWith('.mp4') && existsSync(fin.outputPath))
  const c = e.calls()[0]
  assert.equal(c.args[c.args.indexOf('-f') + 1], 'b[ext=mp4]/b')
  assert.ok(!c.args.includes('--merge-output-format'), 'ffmpeg bloklangan (js rejim): birlashtirish so‘ralmaydi')
  assert.equal(c.cookieExists, true)
  assert.equal(readdirSync(e.tmpDir).length, 0)
})

test('navbat: LOGIN_REQUIRED / YTDLP_FAIL vazifa xatosiga o‘tadi, cookie o‘chadi', async () => {
  for (const [word, code] of [['login', ErrorCode.LOGIN_REQUIRED], ['boom', ErrorCode.YTDLP_FAIL]]) {
    const { q, e, done } = makeQueue('q-' + word, {}, { remuxEngine: 'ffmpeg', ffmpeg: 'ok', ffprobe: 'ok', detail: null, checkedAt: 0 })
    const task = q.add(pageReq('https://www.example.com/' + word))
    const fin = await done(task.id)
    assert.equal(fin.status, 'failed')
    assert.equal(fin.errorCode, code)
    assert.equal(readdirSync(e.tmpDir).length, 0, word)
    if (word === 'boom') assert.ok(fin.errorDetail.includes('ERROR: something exploded'))
    assert.ok(e.calls()[0].args.includes('--merge-output-format'), 'ffmpeg ishlasa birlashtirish yoqiladi')
  }
})

test('navbat: pauza → davom — har ishga tushirishda yangi cookie fayli, oraliqda qolmaydi; bekor qilish qoldiqni tozalaydi', async () => {
  const { q, e, dir } = makeQueue('q-pause')
  const task = q.add(pageReq('https://www.example.com/slow'))
  const cookie = join(e.tmpDir, 'cookies-' + task.id + '.txt')
  for (let i = 0; i < 100 && !existsSync(cookie); i++) await sleep(50)
  assert.ok(existsSync(cookie), 'ishlayotganda cookie fayli bor')
  q.pause(task.id)
  for (let i = 0; i < 100 && q.get(task.id).status !== 'paused'; i++) await sleep(50)
  assert.equal(q.get(task.id).status, 'paused')
  assert.ok(!existsSync(cookie), 'pauzada cookie fayli yo‘q')
  q.resume(task.id)
  for (let i = 0; i < 100 && !existsSync(cookie); i++) await sleep(50)
  assert.ok(existsSync(cookie), 'davomda yangi cookie fayli')
  q.cancel(task.id)
  for (let i = 0; i < 100 && q.get(task.id).status !== 'cancelled'; i++) await sleep(50)
  assert.equal(q.get(task.id).status, 'cancelled')
  assert.ok(!existsSync(cookie))
  assert.equal(readdirSync(dir).filter((n) => n.includes('.part')).length, 0, '.part tozalangan')
})

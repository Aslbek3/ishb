// Dependency-free test servers for the Oqim video sniffer.
// MAIN va OTHER (cross-origin iframe host) portlari OS tomonidan beriladi (listen(0)); haqiqiy manzil startServers() natijasida:
// `{ main, other }` (masalan http://127.0.0.1:54321).
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { generateBrokenTs, generateTs, makeFragmentedMp4Parts } from './tsgen.mjs';

const HOST = '127.0.0.1';
const COOKIE = 'sid=oqim123';
// startServers() 'listening' dan keyin to'ldiradi
let MAIN_ORIGIN = '';
let OTHER_ORIGIN = '';

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(body);
}

const html = (res, body, extra) => send(res, 200, 'text/html; charset=utf-8', body, extra);
const forbidden = (res, why) => send(res, 403, 'text/plain', 'Forbidden: ' + why);
const hasCookie = (req) => (req.headers.cookie || '').includes(COOKIE);
const SET_COOKIE = { 'Set-Cookie': 'sid=oqim123; Path=/; HttpOnly' };

// Serve n deterministic bytes, honoring a single Range header.
function media(req, res, type, size) {
  const buf = Buffer.alloc(size, 7);
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const m = /^bytes=(\d*)-(\d*)$/.exec((req.headers.range || '').trim());
  if (m && (m[1] !== '' || m[2] !== '')) {
    let start, end;
    if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
    else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
    if (start >= size || start > end) {
      res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    const chunk = buf.subarray(start, end + 1);
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': chunk.length });
    return req.method === 'HEAD' ? res.end() : res.end(chunk);
  }
  res.writeHead(200, { ...base, 'Content-Length': size });
  return req.method === 'HEAD' ? res.end() : res.end(buf);
}

/** Pozitsiyaga bog'liq baytlar: bo'laklar noto'g'ri joyga yozilsa checksum farq qiladi. */
export const patternByte = (i) => (i * 7 + (i >> 10)) & 255;
export function patternBuffer(start, end) {
  const b = Buffer.allocUnsafe(end - start + 1);
  for (let i = 0; i < b.length; i++) b[i] = patternByte(start + i);
  return b;
}
/** ?delay=ms — har 64KB orasida kutadi (pauza/bekor testlari uchun); ?size=bayt */
function patternMedia(req, res) {
  const u = new URL(req.url, 'http://x');
  const size = Number(u.searchParams.get('size')) || 6_000_000;
  const delay = Number(u.searchParams.get('delay')) || 0;
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  let start = 0, end = size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec((req.headers.range || '').trim());
  if (m && (m[1] !== '' || m[2] !== '')) {
    start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
    end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (start >= size || start > end) { res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` }); return res.end(); }
    status = 206;
  }
  res.writeHead(status, { ...base, 'Content-Length': end - start + 1, ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD') return res.end();
  let pos = start, closed = false;
  res.on('close', () => { closed = true; });
  const pump = () => {
    if (closed) return;
    if (pos > end) return res.end();
    const to = Math.min(end, pos + 65535);
    res.write(patternBuffer(pos, to));
    pos = to + 1;
    if (delay) setTimeout(pump, delay); else setImmediate(pump);
  };
  pump();
}

/**
 * /throttle/data.bin?key=K&fail=N&status=429&retry=1&size=B — K kaliti bo'yicha dastlabki N ta (bytes=0-0 dan boshqa)
 * so'rovga `status` + `Retry-After: retry`, keyin oddiy pattern ma'lumot. Parallel ulanishlar hisoblanadi.
 */
export const throttleStats = new Map();
function throttleMedia(req, res) {
  const u = new URL(req.url, 'http://x');
  const key = u.searchParams.get('key') || 'default';
  const fail = Number(u.searchParams.get('fail')) || 0;
  const status = Number(u.searchParams.get('status')) || 429;
  const retry = u.searchParams.get('retry');
  let st = throttleStats.get(key);
  if (!st) throttleStats.set(key, (st = { seen: 0, rejected: 0, active: 0, peak: 0, peakAfterReject: 0, events: [] }));
  const isProbe = (req.headers.range || '').trim() === 'bytes=0-0';
  if (!isProbe && st.seen++ < fail) {
    st.rejected++;
    st.events.push({ t: Date.now(), kind: 'reject' });
    res.writeHead(status, { ...(retry ? { 'Retry-After': retry } : {}), 'Content-Length': 0 });
    return res.end();
  }
  if (!isProbe) {
    st.active++;
    st.peak = Math.max(st.peak, st.active);
    if (st.rejected >= fail) st.peakAfterReject = Math.max(st.peakAfterReject, st.active);
    res.on('close', () => { st.active--; });
  }
  return patternMedia(req, res);
}

/** Tayyor buferni Range qo'llab-quvvatlagan holda beradi. */
function bufMedia(req, res, type, buf) {
  const size = buf.length;
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const m = /^bytes=(\d*)-(\d*)$/.exec((req.headers.range || '').trim());
  if (m && (m[1] !== '' || m[2] !== '')) {
    const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
    const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (start >= size || start > end) { res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...base, 'Content-Length': size });
  return res.end(buf);
}

// Haqiqiy (sintetik, lekin tuzilishi to'g'ri) media: ffmpeg'siz remux testlari uchun
const REAL = {};
function realTs(variant) {
  if (!REAL[variant]) {
    REAL[variant] =
      variant === 'h264' ? generateTs({ seconds: 4 })
      : variant === 'hevc' ? generateTs({ seconds: 4, videoCodec: 'hevc' })
      : generateBrokenTs(60000);
  }
  return REAL[variant];
}
function tsSegments(variant) {
  const buf = realTs(variant);
  const per = Math.ceil(buf.length / 4 / 188) * 188;
  return [0, 1, 2, 3].map((i) => buf.subarray(i * per, Math.min(buf.length, (i + 1) * per)));
}
function realMp4() {
  if (!REAL.mp4) {
    const { init, segments } = makeFragmentedMp4Parts({ seconds: 3 });
    REAL.mp4 = Buffer.concat([init, ...segments]);
  }
  return REAL.mp4;
}

const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const ogPage = (title, video) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><meta property="og:video" content="@@MAIN@@${video}"><meta property="og:video:type" content="video/mp4"></head><body><h1>${title}</h1></body></html>`

const PAGES = {
  '/page-cookie.html': {
    headers: SET_COOKIE,
    body: page('cookie', '<h1>cookie</h1><video id=v preload="none" src="/secure/video.mp4" controls width=640 height=360></video>'),
  },
  '/page-source.html': {
    body: page('source',
      '<video preload="none"><source src="/plain/video.mp4" type="video/mp4"></video>' +
      '<audio preload="none" src="/plain/audio.mp3"></audio>'),
  },
  '/page-real.html': { body: page('real', '<video preload="none"><source src="/realmp4/video.mp4" type="video/mp4"></video>') },
  '/page-range.html': {
    body: page('range', `<h1>range</h1><script>
window.addEventListener('load', async () => {
  const ranges = ['bytes=0-99999', 'bytes=100000-199999', 'bytes=200000-299999', 'bytes=300000-399999'];
  for (const r of ranges) {
    try { await (await fetch('/range/video.mp4', { headers: { Range: r } })).arrayBuffer(); } catch (e) {}
  }
  const urls = ['/range/video.mp4?start=0&end=99999', '/range/video.mp4?bytestart=100000&byteend=199999', '/range/video.mp4?range=200000-299999'];
  for (const u of urls) {
    await new Promise((ok) => {
      const x = new XMLHttpRequest();
      x.open('GET', u); x.responseType = 'arraybuffer';
      x.onloadend = ok; x.send();
    });
  }
  document.title = 'range-done';
});
</script>`),
  },
  '/page-hls.html': {
    headers: SET_COOKIE,
    body: page('hls', `<h1>hls</h1><script>
window.addEventListener('load', async () => {
  try {
    const master = await (await fetch('/hls/master.m3u8')).text();
    const uris = master.split('\\n').filter((l) => l && !l.startsWith('#'));
    for (const u of uris) await (await fetch('/hls/' + u)).text();
    for (let i = 0; i < 6; i++) await (await fetch('/hls/v720/seg' + i + '.ts')).arrayBuffer();
  } catch (e) {}
  document.title = 'hls-done';
});
</script>`),
  },
  // yt-dlp zaxirasi testlari: sahifada <video> yo'q (hech narsa ushlanmaydi), faqat og:video
  '/og-page.html': { headers: {}, body: ogPage('og-page', '/plain/video.mp4') },
  '/og-secure.html': { headers: SET_COOKIE, body: ogPage('og-secure', '/secure/video.mp4') },
  '/og-ref.html': { headers: {}, body: ogPage('og-ref', '/ref/video.mp4') },
  '/nothing.html': { headers: {}, body: '<!doctype html><html><head><meta charset="utf-8"><title>nothing</title></head><body><h1>video yo‘q</h1></body></html>' },
  // UI testi: real TS (H.264+AAC), segmentlar sekin keladi (pauza/davom/bekor uchun)
  '/page-tsreal.html': {
    headers: SET_COOKIE,
    body: page('tsreal', `<h1>tsreal</h1><script>
window.addEventListener('load', async () => {
  const q = new URLSearchParams(location.search); const v = q.get('v') || 'h264'; const st = q.get('s') || '6000';
  try { await (await fetch('/tsreal/' + v + '/index.m3u8?step=' + st)).text(); } catch (e) {}
  document.title = 'tsreal-done';
});
</script>`),
  },
  '/page-drm.html': {
    body: page('drm', `<h1>drm</h1><script>
window.addEventListener('load', async () => { try { await (await fetch('/hls-drm/master.m3u8')).text(); } catch (e) {} });
</script>`),
  },
  '/page-dynamic.html': {
    body: page('dynamic', `<h1>dynamic</h1><script>
setTimeout(() => {
  const v = document.createElement('video');
  v.src = '/plain/late.mp4'; v.preload = 'none'; v.controls = true;
  document.body.appendChild(v);
}, 3000);
</script>`),
  },
  '/page-iframe.html': {
    body: page('iframe',
      `<h1>iframe</h1><iframe src="@@OTHER@@/frame-player.html" width=640 height=360></iframe>` +
      `<iframe src="@@OTHER@@/frame-player.html?small=1" width=200 height=120></iframe>`),
  },
  '/page-empty.html': { body: page('empty', '<h1>no media here</h1>') },
};

function hlsMaster() {
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="en",URI="audio/index.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",AUDIO="aud"',
    'v720/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=854x480,CODECS="avc1.64001f,mp4a.40.2",AUDIO="aud"',
    'v480/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.64001f,mp4a.40.2",AUDIO="aud"',
    'v360/index.m3u8',
    '',
  ].join('\n');
}

function hlsMedia() {
  const l = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0'];
  for (let i = 0; i < 6; i++) l.push('#EXTINF:4.0,', `seg${i}.ts`);
  l.push('#EXT-X-ENDLIST', '');
  return l.join('\n');
}

const HLS_DRM = [
  '#EXTM3U', '#EXT-X-VERSION:5', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"',
  '#EXTINF:4.0,', 'seg0.ts', '#EXTINF:4.0,', 'seg1.ts', '#EXT-X-ENDLIST', '',
].join('\n');

const MIME_M3U8 = 'application/vnd.apple.mpegurl';

function mainHandler(req, res) {
  const url = new URL(req.url, MAIN_ORIGIN);
  const p = url.pathname;

  if (p === '/login') {
    return html(res, page('login', '<h1>logged in</h1>'), SET_COOKIE);
  }
  if (p === '/forbidden-page.html') {
    res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><title>403</title><h1>403 Forbidden</h1>');
  }
  if (PAGES[p]) return html(res, PAGES[p].body.replaceAll('@@OTHER@@', OTHER_ORIGIN).replaceAll('@@MAIN@@', MAIN_ORIGIN), PAGES[p].headers);

  if (p === '/plain/video.mp4') return media(req, res, 'video/mp4', 400000);
  if (p === '/plain/late.mp4') return media(req, res, 'video/mp4', 300000);
  if (p === '/plain/audio.mp3') return media(req, res, 'audio/mpeg', 60000);
  if (p === '/direct/video.mp4') return media(req, res, 'video/mp4', 500000);
  if (p === '/direct/noext') return media(req, res, 'video/mp4', 250000);
  if (p === '/range/video.mp4') return media(req, res, 'video/mp4', 1000000);

  // imzolangan HLS: UA 'OqimSigned/1' + Referer (MAIN) + cookie bo'lmasa 403, aks holda playlist
  if (/^\/signed\/\d+\/index\.m3u8$/.test(p)) {
    const ok = req.headers['user-agent'] === 'OqimSigned/1' && (req.headers.referer || '').startsWith(MAIN_ORIGIN + '/') && hasCookie(req);
    if (!ok) return forbidden(res, 'signed url: UA/Referer/cookie mismatch');
    return send(res, 200, MIME_M3U8, '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg0.ts\n#EXT-X-ENDLIST\n');
  }

  if (p === '/pattern/data.bin') return patternMedia(req, res);
  if (p === '/throttle/data.bin') return throttleMedia(req, res);
  if (p === '/pattern-secure/data.bin') return hasCookie(req) ? patternMedia(req, res) : forbidden(res, 'cookie required');

  if (p === '/secure/video.mp4') {
    return hasCookie(req) ? media(req, res, 'video/mp4', 400000) : forbidden(res, 'cookie required');
  }
  if (p === '/ref/video.mp4') {
    return (req.headers.referer || '').startsWith(MAIN_ORIGIN + '/')
      ? media(req, res, 'video/mp4', 400000)
      : forbidden(res, 'referer required');
  }

  if (p === '/hls-drm/master.m3u8') return send(res, 200, MIME_M3U8, HLS_DRM);
  if (p === '/hls-drm/seg0.ts' || p === '/hls-drm/seg1.ts') return media(req, res, 'video/mp2t', 30000);

  // yt-dlp native HLS: media playlist, 4 x 40000 B segments (cookie required)
  if (p.startsWith('/ytdlp/')) {
    if (!hasCookie(req)) return forbidden(res, 'cookie required');
    if (p === '/ytdlp/index.m3u8') {
      const l = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0'];
      const d = url.searchParams.get('delay');
      const n = Math.min(40, Number(url.searchParams.get('n')) || 4);
      for (let i = 0; i < n; i++) l.push('#EXTINF:4.0,', `seg${i}.ts${d ? `?delay=${d}` : ''}`);
      l.push('#EXT-X-ENDLIST', '');
      return send(res, 200, MIME_M3U8, l.join('\n'));
    }
    const sm = /^\/ytdlp\/seg(\d+)\.ts$/.exec(p);
    if (sm) {
      const delay = Number(url.searchParams.get('delay')) || 0;
      const si = Number(sm[1]) % 4; // n > 4 bo'lsa naqsh takrorlanadi
      const body = patternBuffer(si * 40000, si * 40000 + 39999);
      const send2 = () => send(res, 200, 'video/mp2t', body);
      return delay ? setTimeout(send2, delay) : send2();
    }
  }

  // ffmpeg'siz remux testlari: /tsreal/<h264|hevc|broken>/index.m3u8 (cookie kerak), /realmp4/video.mp4
  if (p === '/realmp4/video.mp4') return bufMedia(req, res, 'video/mp4', realMp4());
  const tr = /^\/tsreal\/(h264|hevc|broken)\/(index\.m3u8|seg([0-3])\.ts)$/.exec(p);
  if (tr) {
    if (!hasCookie(req)) return forbidden(res, 'cookie required');
    if (tr[2] === 'index.m3u8') {
      const l = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:0'];
      // ?step=ms — i-segment i*step ms kechikadi (pauza/davom ettirish testlari)
      const step = Number(url.searchParams.get('step')) || 0;
      for (let i = 0; i < 4; i++) l.push('#EXTINF:1.0,', `seg${i}.ts${step ? `?delay=${i * step}` : ''}`);
      l.push('#EXT-X-ENDLIST', '');
      return send(res, 200, MIME_M3U8, l.join('\n'));
    }
    const seg = tsSegments(tr[1])[Number(tr[3])];
    const dl = Number(url.searchParams.get('delay')) || 0;
    return dl ? setTimeout(() => send(res, 200, 'video/mp2t', seg), dl) : send(res, 200, 'video/mp2t', seg);
  }

  if (p.startsWith('/hls/')) {
    if (!hasCookie(req)) return forbidden(res, 'cookie required');
    if (p === '/hls/master.m3u8') return send(res, 200, MIME_M3U8, hlsMaster());
    const m = /^\/hls\/(v720|v480|v360|audio)\/(index\.m3u8|seg[0-5]\.ts)$/.exec(p);
    if (m) {
      if (m[2] === 'index.m3u8') return send(res, 200, MIME_M3U8, hlsMedia());
      return media(req, res, 'video/mp2t', 30000);
    }
  }

  return send(res, 404, 'text/plain', 'Not found');
}

function otherHandler(req, res) {
  const p = new URL(req.url, OTHER_ORIGIN).pathname;
  if (p === '/frame-player.html') {
    const small = new URL(req.url, 'http://x').searchParams.has('small');
    return html(res, page('frame', `<video preload="none" src="/frame/video.mp4${small ? '?small=1' : ''}" controls></video>`));
  }
  if (p === '/frame/video.mp4') return media(req, res, 'video/mp4', 350000);
  return send(res, 404, 'text/plain', 'Not found');
}

export async function startServers() {
  const log = [];
  const wrap = (handler) => http.createServer((req, res) => {
    log.push({ port: req.socket.localPort, method: req.method, url: req.url, headers: { ...req.headers } });
    try { handler(req, res); } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  const servers = [wrap(mainHandler), wrap(otherHandler)];
  // Port 0: OS bo'sh port beradi; 'listening' hodisasini kutib, haqiqiy portni olamiz
  const ports = await Promise.all(servers.map((s) => new Promise((resolve, reject) => {
    s.once('error', reject);
    s.once('listening', () => resolve(s.address().port));
    s.listen(0, HOST);
  })));
  MAIN_ORIGIN = `http://${HOST}:${ports[0]}`;
  OTHER_ORIGIN = `http://${HOST}:${ports[1]}`;
  return {
    log,
    main: MAIN_ORIGIN,
    other: OTHER_ORIGIN,
    stop: () => Promise.all(servers.map((s) => new Promise((r) => {
      s.close(() => r());
      s.closeAllConnections?.();
    }))).then(() => {}),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await startServers();
  console.log(`MAIN  ${MAIN_ORIGIN}`);
  console.log(`OTHER ${OTHER_ORIGIN}`);
  for (const k of Object.keys(PAGES)) console.log(`  ${MAIN_ORIGIN}${k}`);
  console.log(`  ${MAIN_ORIGIN}/login`);
  console.log(`  ${MAIN_ORIGIN}/direct/video.mp4`);
  console.log(`  ${MAIN_ORIGIN}/direct/noext?id=1`);
  console.log(`  ${MAIN_ORIGIN}/hls-drm/master.m3u8`);
}

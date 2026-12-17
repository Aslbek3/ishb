// Reklama ro'yxati va moslash mantig'i (sof funksiya: src/main/adblock/blocklist.ts)
import test from 'node:test'
import assert from 'node:assert/strict'
import { blockedDomains, safeDomains, isBlockedRequest as b } from '../../src/main/adblock/blocklist.ts'

test('ro‘yxat: asosiy tarmoqlar bor, google.com/wikimedia.org/googletagmanager yo‘q', () => {
  for (const d of ['trafficjunky.net', 'exosrv.com', 'realsrv.com', 'clickadu.com', 'doubleclick.net', 'adnxs.com', 'criteo.com', 'taboola.com', 'outbrain.com', 'popads.net', 'propellerads.com', 'exoclick.com', 'mgid.com', 'mc.yandex.ru', 'an.yandex.ru'])
    assert.ok(blockedDomains.includes(d), d)
  for (const d of ['google.com', 'wikimedia.org', 'googletagmanager.com', 'youtube.com', 'vimeo.com']) assert.ok(!blockedDomains.includes(d), d)
  assert.equal(new Set(blockedDomains).size, blockedDomains.length, 'takrorlar yo‘q')
})

test('domen va subdomen bloklanadi', () => {
  assert.ok(b('https://ads.doubleclick.net/x.js', 'script'))
  assert.ok(b('https://mc.yandex.ru/metrika/tag.js', 'script'))
  assert.ok(!b('https://yandex.ru/', 'script'))
  assert.ok(!b('https://notdoubleclick.net/x.js', 'script'))
})

test('mainFrame hech qachon bloklanmaydi', () => {
  assert.ok(!b('https://doubleclick.net/', 'mainFrame'))
})

test('birinchi tomon ($third-party): sahifaning o‘z domeni bloklanmaydi', () => {
  assert.ok(b('https://taboola.com/x.js', 'script', 'https://kun.uz/a'))
  assert.ok(!b('https://cdn.taboola.com/x.js', 'script', 'https://www.taboola.com/page'))
  assert.ok(!b('https://example.com/adserver/x.js', 'script', 'https://example.com/'))
  assert.ok(b('https://cdn.example.net/adserver/x.js', 'script', 'https://example.com/'))
  assert.ok(b('https://example.com/adserver/x.js', 'script')) // initiator noma'lum
})

test('video/media so‘rovlari buzilmaydi', () => {
  assert.ok(!b('https://cdn.video.com/popunder/seg1.m3u8', 'xhr', 'https://video.com/'))
  assert.ok(!b('https://cdn.video.com/pop-under/a.mp4?x=1', 'media', 'https://video.com/'))
  assert.ok(!b('https://cdn.example.com/adserver/clip.ts', 'other', 'https://x.com/'))
  assert.ok(!b('https://rr3.googlevideo.com/videoplayback?pagead=1', 'media', 'https://www.youtube.com/'))
  assert.ok(!b('https://i.ytimg.com/vi/x/a.jpg', 'image', 'https://www.youtube.com/'))
  assert.ok(!b('https://player.vimeo.com/video/1', 'subFrame', 'https://vimeo.com/'))
})

test('xavfsiz domenlar ro‘yxatda emas va ro‘yxat domenlari bilan kesishmaydi', () => {
  for (const s of safeDomains) assert.ok(!blockedDomains.some((d) => d === s || d.endsWith('.' + s)), s)
})

test('noto‘g‘ri URL: bloklanmaydi', () => {
  assert.ok(!b('not a url', 'script'))
})

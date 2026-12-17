import test from 'node:test'
import assert from 'node:assert/strict'
import { computeSuggestions, dedupeKey, MAX_SUGGESTIONS } from '../../src/main/shell/suggest.ts'

const su = (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q)
const now = Date.parse('2026-12-17T00:00:00Z')
const H = [
  { url: 'https://kun.uz/news/1', title: 'Kun.uz yangiliklar', visitedAt: now - 3600e3 },
  { url: 'https://www.youtube.com/watch?v=1', title: 'Kino treyler', visitedAt: now - 86400e3 * 5 },
  { url: 'https://youtube.com/', title: 'YouTube', visitedAt: now - 86400e3 * 9 },
  { url: 'ftp://x/y', title: 'ftp kun', visitedAt: now }
]
const B = [{ url: 'https://kun.uz/', title: 'Kun.uz' }]
const run = (q) => computeSuggestions(q, H, B, 'Google’da qidirish:', su, now)

test('bo‘sh so‘rov: tavsiya yo‘q', () => {
  assert.deepEqual(run('  '), [])
})

test('matn: birinchi qidiruv, keyin moslar', () => {
  const r = run('kun')
  assert.equal(r[0].kind, 'search')
  assert.equal(r[0].title, 'Google’da qidirish: kun')
  assert.equal(r[0].url, su('kun'))
  assert.equal(r[1].kind, 'bookmark') // xatcho‘p yuqoriroq
  assert.ok(!r.some((x) => x.url.startsWith('ftp:')))
})

test('URL kiritilganda birinchi url, oxirida qidiruv', () => {
  const r = run('kun.uz')
  assert.equal(r[0].kind, 'url')
  assert.equal(r[0].url, 'https://kun.uz')
  assert.equal(r.at(-1).kind, 'search')
})

test('takrorlar (www, oxirgi slash) yo‘qotiladi', () => {
  assert.equal(dedupeKey('https://www.YouTube.com/'), dedupeKey('http://youtube.com'))
  const r = run('youtube')
  const yt = r.filter((x) => x.url.includes('youtube.com/') && x.kind === 'history')
  assert.equal(yt.length, 2) // watch?v va bosh sahifa — turli
  const r2 = computeSuggestions('kun.uz', [{ url: 'https://kun.uz/', title: 'x' }], B, 'S', su, now)
  assert.equal(r2.filter((x) => x.kind !== 'search' && dedupeKey(x.url) === 'kun.uz').length, 1)
})

test('bir nechta so‘z: hammasi mos kelishi kerak; mos kelmasa faqat qidiruv', () => {
  const r = run('kino treyler')
  assert.equal(r[1].url, 'https://www.youtube.com/watch?v=1')
  assert.equal(run('zzzz').length, 1)
})

test('chegara', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ url: `https://a${i}.com/`, title: 'a', visitedAt: now }))
  assert.ok(computeSuggestions('a', many, [], 'S', su, now).length <= MAX_SUGGESTIONS)
})

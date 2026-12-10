import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeUrl } from '../../src/main/capture/urlNorm.ts'

const base = 'https://cdn.example.com/v/video.mp4'

test('fragment (#t=) olib tashlanadi', () => {
  assert.equal(normalizeUrl(`${base}#t=10,20`), base)
})

test('range/bytestart/byteend/start/end parametrlari olib tashlanadi', () => {
  for (const q of ['range=0-99', 'bytestart=0&byteend=99', 'start=0&end=99', 'bytes=0-1', 'RANGE=5-9', 'byte_start=1&byte_end=2']) {
    assert.equal(normalizeUrl(`${base}?${q}`), base, q)
  }
})

test('boshqa parametrlar va ularning tartibi saqlanadi', () => {
  assert.equal(normalizeUrl(`${base}?id=7&start=0&token=a%20b&end=9`), `${base}?id=7&token=a+b`)
  assert.equal(normalizeUrl(`${base}?b=1&a=2`), `${base}?b=1&a=2`)
})

test('farqli bo‘laklar bitta URL bo‘ladi', () => {
  const urls = [`${base}?start=0&end=99`, `${base}?bytestart=100&byteend=199`, `${base}?range=200-299#t=3`, base]
  assert.equal(new Set(urls.map(normalizeUrl)).size, 1)
})

test('farqli resurslar farqli qoladi', () => {
  assert.notEqual(normalizeUrl(`${base}?id=1`), normalizeUrl(`${base}?id=2`))
  assert.notEqual(normalizeUrl(base), normalizeUrl('https://cdn.example.com/v/other.mp4'))
})

test('yaroqsiz URL yiqitmaydi', () => {
  assert.equal(normalizeUrl('not a url#frag'), 'not a url')
})

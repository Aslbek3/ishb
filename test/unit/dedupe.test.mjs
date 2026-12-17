import test from 'node:test'
import assert from 'node:assert/strict'
import { findDuplicate, dedupeKeys } from '../../src/main/download/dedupe.ts'

const task = (o) => ({
  id: 't1', url: 'https://cdn.x.uz/v/a.mp4?token=AAA', pageUrl: 'https://x.uz/watch/1#t=5', kind: 'file', quality: null,
  status: 'done', outputPath: '/v/a.mp4', ...o
})
const yes = () => true

test('bir xil URL: takror', () => {
  assert.equal(findDuplicate([task()], { url: 'https://cdn.x.uz/v/a.mp4?token=AAA', kind: 'file', quality: null }, yes)?.id, 't1')
})

test('token o‘zgargan, sahifa va yo‘l bir xil: takror', () => {
  const req = { url: 'https://cdn.x.uz/v/a.mp4?token=BBB', pageUrl: 'https://x.uz/watch/1', kind: 'file', quality: null }
  assert.equal(findDuplicate([task()], req, yes)?.id, 't1')
})

test('boshqa sahifa va boshqa token: takror emas', () => {
  const req = { url: 'https://cdn.x.uz/v/a.mp4?token=BBB', pageUrl: 'https://x.uz/watch/2', kind: 'file', quality: null }
  assert.equal(findDuplicate([task()], req, yes), undefined)
})

test('boshqa sifat: takror emas', () => {
  const hls = (h) => ({ url: 'https://x.uz/m.m3u8', pageUrl: 'https://x.uz/p', kind: 'hls', quality: { height: h, bandwidth: null } })
  assert.equal(findDuplicate([task(hls(720))], hls(480), yes), undefined)
  assert.ok(findDuplicate([task(hls(720))], hls(720), yes))
})

test('fayl diskdan o‘chirilgan: takror emas', () => {
  assert.equal(findDuplicate([task()], { url: task().url, kind: 'file', quality: null }, () => false), undefined)
})

test('xato va bekor qilinganlar takror hisoblanmaydi, yuklanayotgani hisoblanadi', () => {
  const req = { url: task().url, kind: 'file', quality: null }
  assert.equal(findDuplicate([task({ status: 'failed' }), task({ status: 'cancelled' })], req, yes), undefined)
  assert.equal(findDuplicate([task({ status: 'active', outputPath: '' })], req, () => false)?.status, 'active')
})

test('tugagani yuklanayotganidan ustun', () => {
  const req = { url: task().url, kind: 'file', quality: null }
  const list = [task({ id: 'a', status: 'active' }), task({ id: 'b' })]
  assert.equal(findDuplicate(list, req, yes)?.id, 'b')
})

test('range parametrlari kalitga ta’sir qilmaydi', () => {
  assert.deepEqual(dedupeKeys({ url: 'https://a.b/v.mp4?range=0-99', kind: 'file', quality: null }), dedupeKeys({ url: 'https://a.b/v.mp4', kind: 'file', quality: null }))
})

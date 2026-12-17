import test from 'node:test'
import assert from 'node:assert/strict'
import { isKnownVideoHost } from '../../src/main/capture/videoHint.ts'

test('mashhur video saytlari (subdomenlar bilan) taniladi', () => {
  for (const u of ['https://www.youtube.com/watch?v=1', 'https://m.youtube.com/x', 'https://youtu.be/abc', 'https://vimeo.com/1', 'https://x.com/a/status/1', 'https://rutube.ru/video/1'])
    assert.equal(isKnownVideoHost(u), true, u)
})

test('oddiy saytlar va o‘xshash domenlar tanilmaydi', () => {
  for (const u of ['https://www.google.com/', 'https://example.com/video', 'https://notyoutube.com/', 'https://youtube.com.evil.io/', 'not a url'])
    assert.equal(isKnownVideoHost(u), false, u)
})

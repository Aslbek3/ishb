// isBlocked uchun TS ni test/ytdlp.test.mjs kabi kompilyatsiya qilmasdan, domen mantiqini sinaydi
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../../src/main/adblock/blocklist.ts', import.meta.url), 'utf8')
test('blocklist: yangi reklama tarmoqlari ro‘yxatda, google.com emas', () => {
  for (const d of ['trafficjunky.net', 'exosrv.com', 'realsrv.com', 'clickadu.com']) assert.ok(src.includes(`'${d}'`), d)
  assert.ok(!src.includes("'google.com'") && !src.includes("'wikimedia.org'"))
})

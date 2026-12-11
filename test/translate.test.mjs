// Tarjima: sof qismlar (guruhlash, tana, javob). node --test test/translate.test.mjs
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const outDir = join(root, '.test-build-translate')
let core
before(() => {
  rmSync(outDir, { recursive: true, force: true })
  ts.createProgram([join(root, 'src/main/shell/translateCore.ts')], {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, outDir, rootDir: join(root, 'src'), skipLibCheck: true, types: ['node']
  }).emit()
  core = createRequire(import.meta.url)(join(outDir, 'main/shell/translateCore.js'))
})
after(() => rmSync(outDir, { recursive: true, force: true }))

test('makeBatches: belgi va q chegarasi', () => {
  const texts = ['a'.repeat(3000), 'b'.repeat(3000), 'c', 'd']
  assert.deepEqual(core.makeBatches(texts, 4500, 80), [[0], [1, 2, 3]])
  const many = Array.from({ length: 170 }, () => 'x')
  assert.deepEqual(core.makeBatches(many, 4500, 80).map((b) => b.length), [80, 80, 10])
  assert.deepEqual(core.makeBatches([]), [])
  assert.deepEqual(core.makeBatches(['z'.repeat(9000)]), [[0]])
})

test('buildBody: takroriy q va kodlash', () => {
  assert.equal(core.buildBody(['a b', 'x&y=z']), 'q=a%20b&q=x%26y%3Dz')
})

test('parseResponse', () => {
  assert.deepEqual(core.parseResponse([['Salom', 'en'], ['Dunyo', 'en']], 2), ['Salom', 'Dunyo'])
  assert.deepEqual(core.parseResponse(['Salom', 'en'], 1), ['Salom'])
  assert.deepEqual(core.parseResponse([['Salom', 'en']], 1), ['Salom'])
  assert.equal(core.parseResponse([['Salom', 'en']], 2), null)
  assert.equal(core.parseResponse({ error: 1 }, 1), null)
  assert.equal(core.parseResponse([[1]], 1), null)
})

test('keepSpaces', () => {
  assert.equal(core.keepSpaces('  hi \n', ' Salom '), '  Salom \n')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPageMenu, buildTabMenu, buildTabBarMenu, shortSelection, tidy } from '../../src/main/shell/menus.ts'

const tr = (k) => k
const base = { linkURL: '', srcURL: '', mediaType: 'none', selectionText: '', isEditable: false, editFlags: { canCopy: false, canCut: false, canPaste: true } }
const st = { canGoBack: true, canGoForward: false, isWebPage: true, hasCaptured: false }
const kinds = (m) => m.filter((x) => x.action).map((x) => x.action.kind)

test('oddiy sahifa: orqaga/oldinga/yangilash/tarjima', () => {
  const m = buildPageMenu(base, st, tr)
  assert.deepEqual(kinds(m), ['back', 'forward', 'reload', 'translate'])
  assert.equal(m[0].enabled, true)
  assert.equal(m[1].enabled, false)
})

test('havola: yangi tabda ochish va nusxalash; javascript: havola ochilmaydi', () => {
  const m = buildPageMenu({ ...base, linkURL: 'https://a.com/x' }, st, tr)
  assert.deepEqual(kinds(m), ['openLink', 'copyText'])
  const m2 = buildPageMenu({ ...base, linkURL: 'javascript:alert(1)' }, st, tr)
  assert.deepEqual(kinds(m2), ['copyText'])
  const m3 = buildPageMenu({ ...base, linkURL: 'mailto:a@b.c' }, st, tr)
  assert.equal(m3.find((x) => x.action?.kind === 'copyText').action.text, 'a@b.c')
})

test('rasm: nusxalash, manzilni nusxalash', () => {
  const m = buildPageMenu({ ...base, mediaType: 'image', srcURL: 'https://a.com/i.png' }, st, tr)
  assert.deepEqual(kinds(m), ['copyImage', 'copyText'])
  const d = buildPageMenu({ ...base, mediaType: 'image', srcURL: 'data:image/png;base64,AAAA' }, st, tr)
  assert.deepEqual(kinds(d), ['copyImage'])
})

test('tanlangan matn: nusxalash va qidirish (qisqartirilgan)', () => {
  const long = 'a'.repeat(100)
  const m = buildPageMenu({ ...base, selectionText: long, editFlags: { canCopy: true, canCut: false, canPaste: false } }, st, tr)
  assert.deepEqual(kinds(m), ['edit', 'search'])
  assert.ok(m[1].label.endsWith('…»'))
  assert.equal(shortSelection('  a   b '), 'a b')
})

test('tahrirlanadigan maydon: qirqish/nusxalash/qo‘yish holati', () => {
  const m = buildPageMenu({ ...base, isEditable: true, editFlags: { canCopy: false, canCut: false, canPaste: true } }, st, tr)
  assert.deepEqual(m.filter((x) => x.action).map((x) => [x.action.cmd, x.enabled]), [['cut', false], ['copy', false], ['paste', true]])
})

test('video: ushlangan bo‘lsa "Videoni yuklash", bo‘lmasa "Sayt orqali"', () => {
  assert.ok(kinds(buildPageMenu({ ...base, mediaType: 'video', srcURL: 'blob:x' }, st, tr)).includes('downloadViaSite'))
  assert.ok(kinds(buildPageMenu({ ...base, mediaType: 'video' }, { ...st, hasCaptured: true }, tr)).includes('downloadVideo'))
  assert.ok(!kinds(buildPageMenu({ ...base, mediaType: 'video' }, { ...st, isWebPage: false }, tr)).includes('downloadViaSite'))
})

test('ajratgichlar toza', () => {
  const t = tidy([{ separator: true }, { label: 'a' }, { separator: true }, { separator: true }, { label: 'b' }, { separator: true }])
  assert.deepEqual(t.map((x) => x.label ?? '-'), ['a', '-', 'b'])
})

test('tab menyulari', () => {
  assert.deepEqual(buildTabMenu({ internal: false, tabCount: 1 }, tr).filter((x) => x.action).map((x) => [x.action, x.enabled]), [['reload', true], ['duplicate', true], ['closeOthers', false], ['close', undefined]])
  assert.equal(buildTabMenu({ internal: true, tabCount: 3 }, tr)[0].enabled, false)
  assert.equal(buildTabBarMenu({ canReopen: false }, tr).find((x) => x.action === 'reopen').enabled, false)
})

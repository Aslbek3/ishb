import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveInput, isSafeNavigationUrl, externalScheme, isOpenableUrl, internalPageOf, searchUrl } from '../../src/main/shell/urls.ts'

test('resolveInput: oddiy URL va host', () => {
  assert.equal(resolveInput('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(resolveInput('example.com'), 'https://example.com')
  assert.equal(resolveInput('localhost:3000/x'), 'https://localhost:3000/x')
  assert.equal(resolveInput('  '), 'about:blank')
  assert.equal(resolveInput('about:blank'), 'about:blank')
})

test('resolveInput: qidiruv', () => {
  assert.equal(resolveInput('o‘zbek kino'), searchUrl('o‘zbek kino'))
  assert.equal(resolveInput('kino'), searchUrl('kino'))
})

test('resolveInput: xavfli sxemalar rad etiladi', () => {
  for (const u of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'chrome://settings', 'view-source:https://a.com', 'blob:https://a.com/x', 'about:config', 'vbscript:x'])
    assert.equal(resolveInput(u), 'about:blank', u)
})

test('resolveInput: oqim:// faqat ichki sahifa', () => {
  assert.equal(resolveInput('oqim://downloads'), 'oqim://downloads')
  assert.equal(internalPageOf('oqim://settings'), 'settings')
  assert.equal(internalPageOf('oqim://evil'), null)
  assert.equal(internalPageOf('https://oqim://settings'), null)
})

test('isSafeNavigationUrl / externalScheme / isOpenableUrl', () => {
  assert.ok(isSafeNavigationUrl('https://a.com'))
  assert.ok(isSafeNavigationUrl('http://a.com'))
  assert.ok(isSafeNavigationUrl('about:blank'))
  for (const u of ['javascript:1', 'data:text/html,x', 'file:///c:/x', 'mailto:a@b.c', 'ftp://a', 'blob:x']) assert.ok(!isSafeNavigationUrl(u), u)
  assert.equal(externalScheme('mailto:a@b.c'), 'mailto')
  assert.equal(externalScheme('TEL:+998'), 'tel')
  assert.equal(externalScheme('https://a.com'), null)
  assert.equal(externalScheme('smb://x'), null)
  assert.ok(isOpenableUrl('https://a.com') && !isOpenableUrl('javascript:1') && !isOpenableUrl('about:blank'))
})

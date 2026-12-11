import { net, type WebContents } from 'electron'
import { buildBody, keepSpaces, makeBatches, parseResponse, MAX_CHARS } from './translateCore'

const ENDPOINT = 'https://translate.googleapis.com/translate_a/t'
const CONCURRENCY = 3
const SECOND_PASS_MS = 2500

/** Sahifa ichida: yangi (hali tarjima qilinmagan) matn tugunlarini yig'adi. */
const COLLECT_JS = `(() => {
  const S = window.__oqimTr || (window.__oqimTr = { map: new Map(), pending: [] });
  const skip = new Set(['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','INPUT','CODE','PRE','SELECT','OPTION']);
  const out = []; S.pending = [];
  if (!document.body) return out;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const v = n.nodeValue;
    if (!v || !v.trim() || S.map.has(n)) continue;
    const p = n.parentElement;
    if (!p || skip.has(p.tagName) || p.isContentEditable) continue;
    S.pending.push(n); out.push(v);
  }
  return out;
})()`

const applyJs = (translated: (string | null)[]): string => `(() => {
  const S = window.__oqimTr; if (!S) return 0;
  const tr = ${JSON.stringify(translated)}; let c = 0;
  S.pending.forEach((n, i) => {
    const t = tr[i]; if (t == null || !n.isConnected) return;
    S.map.set(n, n.nodeValue); n.nodeValue = t; c++;
  });
  S.pending = []; return c;
})()`

const RESTORE_JS = `(() => {
  const S = window.__oqimTr; if (!S) return 0; let c = 0;
  S.map.forEach((orig, n) => { if (n.isConnected) { n.nodeValue = orig; c++; } });
  S.map.clear(); S.pending = []; return c;
})()`

/** wc bo'yicha avlod raqami: yangi buyruq kelganda eski ikkinchi o'tish bekor bo'ladi */
const generation = new WeakMap<WebContents, number>()
const timers = new WeakMap<WebContents, NodeJS.Timeout>()

async function fetchBatch(texts: string[], lang: string): Promise<string[] | null> {
  try {
    const res = await net.fetch(`${ENDPOINT}?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: buildBody(texts)
    })
    if (!res.ok) return null
    return parseResponse(await res.json(), texts.length)
  } catch {
    return null
  }
}

/** Bitta o'tish: yangi matnlarni yig'ish -> tarjima -> joylash. Muvaffaqiyatli joylanganlar soni (yoki -1: xato). */
async function pass(wc: WebContents, lang: string, gen: number): Promise<number> {
  if (wc.isDestroyed()) return -1
  const texts = (await wc.executeJavaScript(COLLECT_JS)) as string[]
  if (!Array.isArray(texts) || texts.length === 0) return 0
  // bir xil matnlarni bir marta yuboramiz
  const uniq: string[] = []
  const idx = new Map<string, number>()
  const keys = texts.map((x) => {
    const k = x.trim().slice(0, MAX_CHARS)
    if (!idx.has(k)) {
      idx.set(k, uniq.length)
      uniq.push(k)
    }
    return idx.get(k) as number
  })
  const batches = makeBatches(uniq)
  const result: (string | null)[] = new Array(uniq.length).fill(null)
  let next = 0
  let failed = 0
  const worker = async (): Promise<void> => {
    while (next < batches.length) {
      const b = batches[next++]
      const res = await fetchBatch(b.map((i) => uniq[i]), lang)
      if (!res) failed++
      else b.forEach((i, j) => (result[i] = res[j]))
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker))
  if (wc.isDestroyed() || generation.get(wc) !== gen) return 0
  const final = texts.map((orig, i) => {
    const r = result[keys[i]]
    if (r == null) return null
    return keepSpaces(orig, r)
  })
  await wc.executeJavaScript(applyJs(final))
  return failed === batches.length ? -1 : texts.length
}

/**
 * Sahifani joyida tarjima qiladi (lang: 'uz'|'ru'|'en') yoki asl holatini tiklaydi ('off'/'orig').
 * true — kamida bir qism tarjima qilindi yoki tiklandi; false — xato (sahifa o'zgarishsiz qoladi).
 */
export async function translatePage(wc: WebContents, lang: string): Promise<boolean> {
  const gen = (generation.get(wc) ?? 0) + 1
  generation.set(wc, gen)
  const old = timers.get(wc)
  if (old) clearTimeout(old)
  try {
    if (lang === 'off' || lang === 'orig') {
      await wc.executeJavaScript(RESTORE_JS)
      return true
    }
    const n = await pass(wc, lang, gen)
    if (n < 0) return false
    timers.set(
      wc,
      setTimeout(() => {
        if (generation.get(wc) === gen) void pass(wc, lang, gen).catch(() => undefined)
      }, SECOND_PASS_MS)
    )
    return true
  } catch {
    return false
  }
}

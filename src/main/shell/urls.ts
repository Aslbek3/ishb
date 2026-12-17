/** Xavfli sxemalar: manzil satridan ham, sahifa navigatsiyasidan ham rad etiladi. */
const BLOCKED_SCHEME = /^(javascript|data|file|vbscript|chrome|chrome-extension|devtools|view-source|blob|filesystem|ftp|about(?!:blank\s*$)):/i

export function searchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`
}

/** Manzil satridagi matnni xavfsiz URL (http/https, about:blank, oqim://) yoki Google qidiruviga aylantiradi. */
export function resolveInput(raw: string): string {
  const text = raw.trim()
  if (!text) return 'about:blank'
  if (/^about:blank$/i.test(text)) return 'about:blank'
  if (/^https?:\/\//i.test(text)) return text
  if (/^oqim:\/\/[a-z]+(\/[\w-]*)?$/i.test(text)) return text.toLowerCase()
  if (BLOCKED_SCHEME.test(text)) return 'about:blank'
  const looksLikeHost =
    !/\s/.test(text) && (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/|\?|#|$)/i.test(text))
  if (looksLikeHost) return `https://${text}`
  return searchUrl(text)
}

/** `oqim://downloads` kabi ichki manzildan sahifa nomi (faqat ma'lum sahifalar). */
export function internalPageOf(url: string): 'downloads' | 'history' | 'settings' | 'player' | null {
  const m = /^oqim:\/\/(downloads|history|settings|player)\/?$/i.exec(url.trim())
  return m ? (m[1].toLowerCase() as 'downloads' | 'history' | 'settings' | 'player') : null
}

/** Sahifa ichida navigatsiyaga ruxsat berilgan manzilmi (http/https/about:blank). */
export function isSafeNavigationUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^about:blank$/i.test(url)
}

/** Tizim ilovasida ochiladigan yagona sxemalar. */
export function externalScheme(url: string): 'mailto' | 'tel' | null {
  const m = /^(mailto|tel):/i.exec(url.trim())
  return m ? (m[1].toLowerCase() as 'mailto' | 'tel') : null
}

/** window.open / yangi tab uchun: faqat http(s). */
export function isOpenableUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

/** Bosh sahifa (yangi tab, Home tugmasi) */
export const HOME_URL = 'https://www.google.com'

/** Yangi tab boshlang'ich manzili. Testlarda (OQIM_TEST=1) oflayn va aniq bo'lishi uchun about:blank. */
export function newTabUrl(): string {
  return process.env['OQIM_TEST'] === '1' ? 'about:blank' : HOME_URL
}

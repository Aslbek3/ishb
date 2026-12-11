/** Manzil satridagi matnni URL yoki Google qidiruviga aylantiradi. */
export function resolveInput(raw: string): string {
  const text = raw.trim()
  if (!text) return 'about:blank'
  if (/^(https?|file|about|chrome):/i.test(text)) return text
  const looksLikeHost =
    !/\s/.test(text) && (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/|\?|#|$)/i.test(text))
  if (looksLikeHost) return `https://${text}`
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`
}

/** Bosh sahifa (yangi tab, Home tugmasi) */
export const HOME_URL = 'https://www.google.com'

/** Yangi tab boshlang'ich manzili. Testlarda (OQIM_TEST=1) oflayn va aniq bo'lishi uchun about:blank. */
export function newTabUrl(): string {
  return process.env['OQIM_TEST'] === '1' ? 'about:blank' : HOME_URL
}

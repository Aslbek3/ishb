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

/** translate.goog manzili: example.com -> example-com.translate.goog */
export function translateUrl(pageUrl: string, lang: string): string {
  const q = `_x_tr_sl=auto&_x_tr_tl=${lang}&_x_tr_hl=${lang}`
  try {
    const u = new URL(pageUrl)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      const host = u.hostname.replace(/-/g, '--').replace(/\./g, '-')
      const sep = u.search ? '&' : '?'
      return `https://${host}.translate.goog${u.pathname}${u.search}${sep}${q}${u.hash}`
    }
  } catch {
    /* pastdagi umumiy shaklga tushadi */
  }
  return `https://translate.goog/?${q}&u=${encodeURIComponent(pageUrl)}`
}

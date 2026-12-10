/** Bo'lak/oraliq parametrlari — ular bir xil resursning turli qismlarini bildiradi. */
const RANGE_PARAMS = new Set([
  'range',
  'bytestart',
  'byteend',
  'byte_start',
  'byte_end',
  'bytes',
  'start',
  'end'
])

/**
 * URL'ni solishtirish uchun normallashtiradi: fragment (#t=) va range/start/end kabi
 * parametrlar olib tashlanadi. Boshqa parametrlar tartibi o'zgarmaydi.
 */
export function normalizeUrl(raw: string): string {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    const i = raw.indexOf('#')
    return i < 0 ? raw : raw.slice(0, i)
  }
  u.hash = ''
  if (u.search) {
    const kept = new URLSearchParams()
    for (const [k, v] of u.searchParams) if (!RANGE_PARAMS.has(k.toLowerCase())) kept.append(k, v)
    const s = kept.toString()
    // asl kodlashni saqlash uchun: faqat o'zgargan bo'lsa qayta yig'amiz
    if (kept.size !== [...u.searchParams].length) u.search = s
  }
  return u.href
}

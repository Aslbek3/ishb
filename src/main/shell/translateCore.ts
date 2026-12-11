/** Tarjima: sof (electron'siz) qismlar — guruhlash, so'rov tanasi, javobni o'qish. */

export const MAX_CHARS = 4500
export const MAX_QUERIES = 80

/** Matnlarni (indekslar bo'yicha) so'rov guruhlariga bo'ladi: har guruh <= maxChars belgi va <= maxQ ta q. */
export function makeBatches(texts: string[], maxChars = MAX_CHARS, maxQ = MAX_QUERIES): number[][] {
  const batches: number[][] = []
  let cur: number[] = []
  let size = 0
  texts.forEach((txt, i) => {
    const len = txt.length
    if (cur.length > 0 && (size + len > maxChars || cur.length >= maxQ)) {
      batches.push(cur)
      cur = []
      size = 0
    }
    cur.push(i)
    size += len
  })
  if (cur.length > 0) batches.push(cur)
  return batches
}

/** form-urlencoded tana: q=...&q=... */
export function buildBody(texts: string[]): string {
  return texts.map((s) => `q=${encodeURIComponent(s)}`).join('&')
}

/** Javobni (har q uchun bitta yozuv) matnlar ro'yxatiga aylantiradi; mos kelmasa null. */
export function parseResponse(json: unknown, expected: number): string[] | null {
  if (!Array.isArray(json)) return null
  let items: unknown[] = json
  // bitta q bo'lsa Google ba'zan ["matn","en"] qaytaradi
  if (expected === 1 && json.length >= 1 && typeof json[0] === 'string') items = [json[0]]
  if (items.length !== expected) return null
  const out: string[] = []
  for (const it of items) {
    if (typeof it === 'string') out.push(it)
    else if (Array.isArray(it) && typeof it[0] === 'string') out.push(it[0])
    else return null
  }
  return out
}

/** Chetdagi bo'sh joylarni saqlab, tarjimani joylaydi. */
export function keepSpaces(original: string, translated: string): string {
  const lead = /^\s*/.exec(original)?.[0] ?? ''
  const trail = /\s*$/.exec(original)?.[0] ?? ''
  return lead + translated.trim() + trail
}

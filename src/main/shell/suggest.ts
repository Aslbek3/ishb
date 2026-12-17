/** Manzil satri tavsiyalari: sof hisoblash (tarix + xatcho'plar + qidiruv). Electron'ga bog'liq emas. */

export interface SuggestSource {
  url: string
  title: string
  /** Faqat tarix uchun: tashrif vaqti (ms) */
  visitedAt?: number
}

export type SuggestKind = 'url' | 'search' | 'bookmark' | 'history'

export interface Suggestion {
  kind: SuggestKind
  /** Ko'rsatiladigan asosiy matn */
  title: string
  /** Ikkinchi qator (URL) */
  hint: string
  /** Tanlanganda ochiladigan manzil (qidiruv bo'lsa qidiruv URL'i) */
  url: string
}

export const MAX_SUGGESTIONS = 7

const strip = (u: string): string =>
  u
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '')

/** Takrorlarni yo'qotish uchun kalit: sxema, www va oxirgi "/" siz, kichik harf */
export function dedupeKey(u: string): string {
  return strip(u).toLowerCase()
}

function looksLikeUrl(q: string): boolean {
  if (/\s/.test(q)) return false
  if (/^https?:\/\/\S+/i.test(q)) return true
  return /^localhost(:\d+)?(\/|$)/i.test(q) || /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/|\?|#|$)/i.test(q)
}

function scoreOf(q: string, tokens: string[], s: SuggestSource, bookmark: boolean, now: number): number {
  const bare = strip(s.url).toLowerCase()
  const title = s.title.toLowerCase()
  const hay = `${bare} ${title}`
  if (!tokens.every((t) => hay.includes(t))) return -1
  let score = bookmark ? 30 : 0
  const host = bare.split(/[/?#]/)[0]
  if (host.startsWith(q)) score += 60
  else if (bare.startsWith(q)) score += 45
  else if (host.includes(q)) score += 25
  if (title.startsWith(q)) score += 20
  else if (title.includes(q)) score += 10
  if (s.visitedAt) {
    const days = Math.max(0, (now - s.visitedAt) / 86_400_000)
    score += Math.max(0, 10 - days) // yangi tashriflar yuqoriroq
  }
  return score
}

/**
 * @param query foydalanuvchi yozgani
 * @param searchLabel "Google'da qidirish" (i18n'dan)
 * @param searchUrl qidiruv URL yasovchi
 */
export function computeSuggestions(
  query: string,
  history: SuggestSource[],
  bookmarks: SuggestSource[],
  searchLabel: string,
  searchUrl: (q: string) => string,
  now: number = Date.now()
): Suggestion[] {
  const raw = query.trim()
  if (!raw) return []
  const q = raw.toLowerCase()
  const tokens = q.split(/\s+/).filter(Boolean)

  const out: Suggestion[] = []
  if (looksLikeUrl(raw)) {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    out.push({ kind: 'url', title: raw, hint: '', url })
  } else {
    out.push({ kind: 'search', title: `${searchLabel} ${raw}`, hint: '', url: searchUrl(raw) })
  }

  const seen = new Set<string>([dedupeKey(out[0].url)])
  const cands: { s: Suggestion; score: number }[] = []
  const add = (list: SuggestSource[], bookmark: boolean): void => {
    for (const e of list) {
      if (!/^https?:\/\//i.test(e.url)) continue
      const score = scoreOf(q, tokens, e, bookmark, now)
      if (score < 0) continue
      cands.push({
        score,
        s: { kind: bookmark ? 'bookmark' : 'history', title: e.title || strip(e.url), hint: strip(e.url), url: e.url }
      })
    }
  }
  add(bookmarks, true)
  add(history, false)
  // barqaror tartib: ball bo'yicha kamayish (teng bo'lsa kiritilish tartibi: xatcho'p, keyin yangi tarix)
  cands
    .map((c, i) => ({ ...c, i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .forEach(({ s }) => {
      if (out.length >= MAX_SUGGESTIONS) return
      const k = dedupeKey(s.url)
      if (seen.has(k)) return
      seen.add(k)
      out.push(s)
    })

  // URL kiritilganda ham oxirida qidiruv varianti qolsin (joy bo'lsa)
  if (out[0].kind === 'url' && out.length < MAX_SUGGESTIONS) {
    out.push({ kind: 'search', title: `${searchLabel} ${raw}`, hint: '', url: searchUrl(raw) })
  }
  return out
}

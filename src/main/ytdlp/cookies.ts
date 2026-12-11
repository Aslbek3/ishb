import { readdirSync, rmSync } from 'node:fs'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session } from 'electron'

/** Electron `Cookie` ning bizga kerak qismi (testlarda soxta sessiya bilan almashtiriladi). */
export interface CookieLike {
  name: string
  value: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  /** soniya (epoch); sessiya cookie'sida yo'q */
  expirationDate?: number
  session?: boolean
}

/** Ikki bo'lakli umumiy suffikslar (to'liq Public Suffix List emas — eng keng tarqalganlari). */
const MULTI_SUFFIX = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz', 'net.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr', 'co.in', 'net.in', 'org.in', 'co.id',
  'com.br', 'net.br', 'org.br', 'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.ve', 'com.uy',
  'com.cn', 'net.cn', 'org.cn', 'com.hk', 'com.tw', 'com.sg', 'com.my', 'com.ph', 'com.vn',
  'com.tr', 'com.ua', 'com.ru', 'com.pl', 'com.es', 'com.pt', 'com.gr', 'com.eg', 'com.sa',
  'co.za', 'co.il', 'co.th', 'co.ke', 'com.ng', 'com.pk', 'com.bd', 'com.uz', 'co.uz', 'com.kz', 'com.tj'
])
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'ne', 'or', 'go', 'mil'])

function isIp(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
}

/** Xostning eTLD+1 qismi: `video.cdn.example.co.uk` → `example.co.uk`. IP va bir bo'lakli nomlar o'zgarishsiz. */
export function registrableDomain(host: string): string {
  const h = host.trim().toLowerCase().replace(/^\.+|\.+$/g, '').replace(/^\[|\]$/g, '')
  if (!h || isIp(h)) return h
  const labels = h.split('.')
  if (labels.length <= 2) return h
  const last2 = labels.slice(-2).join('.')
  const cc = labels[labels.length - 1].length === 2 && SECOND_LEVEL.has(labels[labels.length - 2])
  return MULTI_SUFFIX.has(last2) || cc ? labels.slice(-3).join('.') : last2
}

/** Cookie sahifaning eTLD+1 domeniga (yoki uning subdomenlariga) tegishlimi. */
export function belongsTo(cookieDomain: string | undefined, site: string): boolean {
  const d = (cookieDomain ?? '').trim().toLowerCase().replace(/^\./, '')
  return d !== '' && (d === site || d.endsWith(`.${site}`))
}

/**
 * Sahifa uchun cookie'lar: HttpOnly ham olinadi (main'da `session.cookies` HttpOnly'ni yashirmaydi),
 * lekin faqat sahifaning eTLD+1 domeni va subdomenlari — boshqa saytlarning cookie'lari fayl'ga tushmaydi.
 */
export async function collectCookies(ses: Pick<Session, 'cookies'>, pageUrl: string): Promise<CookieLike[]> {
  let host: string
  try {
    host = new URL(pageUrl).hostname
  } catch {
    return []
  }
  const site = registrableDomain(host)
  if (!site) return []
  const all = (await ses.cookies.get({ domain: site })) as CookieLike[]
  const seen = new Set<string>()
  const out: CookieLike[] = []
  for (const c of all) {
    if (!belongsTo(c.domain, site)) continue
    const key = `${c.name}\0${c.domain}\0${c.path}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}

/** Netscape cookie fayli matni. HttpOnly — `#HttpOnly_` prefiksi (yt-dlp tushunadi); sessiya cookie'si — expiry 0. */
export function toNetscape(cookies: CookieLike[]): string {
  const lines = ['# Netscape HTTP Cookie File', '# Oqim tomonidan vaqtincha yaratilgan; vazifa tugagach o‘chiriladi.']
  for (const c of cookies) {
    const domain = (c.domain ?? '').trim()
    const name = c.name ?? ''
    const value = c.value ?? ''
    if (!domain || !name || /[\t\r\n]/.test(domain + name + value)) continue
    const sub = domain.startsWith('.') ? 'TRUE' : 'FALSE'
    const path = c.path && !/[\t\r\n]/.test(c.path) ? c.path : '/'
    const expiry = c.session || c.expirationDate == null ? 0 : Math.max(0, Math.floor(c.expirationDate))
    lines.push(
      [`${c.httpOnly ? '#HttpOnly_' : ''}${domain}`, sub, path, c.secure ? 'TRUE' : 'FALSE', String(expiry), name, value].join('\t')
    )
  }
  return lines.join('\n') + '\n'
}

export interface CookieFile {
  path: string
  count: number
  /** Faylni o'chiradi (qayta chaqirish xavfsiz). */
  remove: () => Promise<void>
}

/** `<dir>/cookies-<jobId>.txt` (huquq 0600). Har vazifa o'z faylini oladi — parallel yuklashda umumiy fayl yo'q. */
export async function writeCookieFile(dir: string, jobId: string, cookies: CookieLike[]): Promise<CookieFile> {
  if (!/^[\w-]+$/.test(jobId)) throw new Error('bad job id')
  await mkdir(dir, { recursive: true })
  const path = join(dir, `cookies-${jobId}.txt`)
  await writeFile(path, toNetscape(cookies), { encoding: 'utf8', mode: 0o600 })
  await chmod(path, 0o600).catch(() => undefined) // Windows'da ma'nosiz, xato bermaydi
  return {
    path,
    count: cookies.length,
    remove: () => rm(path, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  }
}

/** Ilova to'satdan yopilgan bo'lsa qolib ketgan cookie fayllari: ishga tushganda (navbat tiklanishidan OLDIN) o'chiriladi. */
export function cleanStaleCookiesSync(dir: string): number {
  let n = 0
  try {
    for (const name of readdirSync(dir)) {
      if (!/^cookies-[\w-]+\.txt$/.test(name)) continue
      rmSync(join(dir, name), { force: true })
      n++
    }
  } catch {
    /* papka yo'q */
  }
  return n
}

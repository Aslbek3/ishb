/** HLS master/media va DASH MPD variantlarini ajratish (sof funksiyalar, tarmoqsiz). */
import type { Variant } from '../../shared/capture'

function lines(text: string): string[] {
  if (typeof text !== 'string') return []
  return text.replace(/^﻿/, '').split(/\r\n|\r|\n/).map((l) => l.trim())
}

function resolve(rel: string, base: string): string | null {
  try {
    return new URL(rel, base).href
  } catch {
    return null
  }
}

/** `KEY=VAL,KEY2="a,b"` ro'yxatini ajratadi. */
function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([A-Za-z0-9-]+)=("([^"]*)"|[^,]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) !== null) {
    out[m[1].toUpperCase()] = m[3] !== undefined ? m[3] : m[2]
  }
  return out
}

function num(v: string | undefined | null): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function sortVariants(variants: Variant[]): Variant[] {
  const bw = (v: Variant): number => v.bandwidth ?? 0
  return [...variants].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'video' ? -1 : 1
    if (a.kind === 'video') {
      const dh = (b.height ?? 0) - (a.height ?? 0)
      if (dh !== 0) return dh
    }
    return bw(b) - bw(a)
  })
}

function dedupe(variants: Variant[]): Variant[] {
  const seen = new Set<string>()
  const out: Variant[] = []
  for (const v of variants) {
    const key = [v.kind, v.url, v.height, v.bandwidth, v.codecs, v.repId ?? ''].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(v)
  }
  return out
}

export function parseHlsMaster(
  text: string,
  baseUrl: string,
  headers: Record<string, string>
): { variants: Variant[]; childUrls: string[] } {
  const variants: Variant[] = []
  const childUrls: string[] = []
  try {
    const ls = lines(text)
    for (let i = 0; i < ls.length; i++) {
      const line = ls[i]
      if (/^#EXT-X-STREAM-INF:/i.test(line)) {
        const a = parseAttrs(line.slice(line.indexOf(':') + 1))
        let uri: string | null = null
        for (let j = i + 1; j < ls.length; j++) {
          if (ls[j] === '' || ls[j].startsWith('#')) continue
          uri = ls[j]
          i = j
          break
        }
        if (!uri) continue
        const url = resolve(uri, baseUrl)
        if (!url) continue
        let width: number | null = null
        let height: number | null = null
        const r = /^(\d+)\s*x\s*(\d+)$/i.exec(a.RESOLUTION ?? '')
        if (r) {
          width = Number(r[1])
          height = Number(r[2])
        }
        variants.push({
          kind: 'video',
          height,
          width,
          bandwidth: num(a.BANDWIDTH),
          codecs: a.CODECS || null,
          url,
          headers,
          lang: null
        })
        childUrls.push(url)
      } else if (/^#EXT-X-MEDIA:/i.test(line)) {
        const a = parseAttrs(line.slice(line.indexOf(':') + 1))
        if ((a.TYPE ?? '').toUpperCase() !== 'AUDIO' || !a.URI) continue
        const url = resolve(a.URI, baseUrl)
        if (!url) continue
        variants.push({
          kind: 'audio',
          height: null,
          width: null,
          bandwidth: null,
          codecs: a.CODECS || null,
          url,
          headers,
          lang: a.LANGUAGE || null
        })
        childUrls.push(url)
      }
    }
  } catch {
    // jim
  }
  return { variants: sortVariants(dedupe(variants)), childUrls: [...new Set(childUrls)] }
}

/** HLS media playlist davomiyligi: #EXTINF yig'indisi (soniya); topilmasa null. */
export function hlsDuration(text: string): number | null {
  let sum = 0
  for (const l of lines(text)) {
    const m = /^#EXTINF:\s*([\d.]+)/i.exec(l)
    if (m) sum += Number(m[1]) || 0
  }
  return sum > 0 ? sum : null
}

/** MPD mediaPresentationDuration (ISO-8601, masalan PT1H2M3.5S) soniyalarda; topilmasa null. */
export function mpdDuration(text: string): number | null {
  const m = /mediaPresentationDuration\s*=\s*["']P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?["']/i.exec(text)
  if (!m) return null
  const sec = Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)
  return sec > 0 ? sec : null
}

export function parseHlsSegments(text: string, baseUrl: string): string[] {
  const out: string[] = []
  try {
    for (const l of lines(text)) {
      if (l === '' || l.startsWith('#')) continue
      const u = resolve(l, baseUrl)
      if (u) out.push(u)
    }
  } catch {
    // jim
  }
  return out
}

function attrOf(tag: string, name: string): string | null {
  const m = new RegExp(`(?:^|[\\s<])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? '') : null
}

export function parseMpd(text: string, baseUrl: string, headers: Record<string, string>): Variant[] {
  const out: Variant[] = []
  try {
    const t = (typeof text === 'string' ? text : '').replace(/^﻿/, '')
    const asRe = /<(?:[\w.-]+:)?AdaptationSet\b([^>]*?)(\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?AdaptationSet\s*>)/gi
    let am: RegExpExecArray | null
    while ((am = asRe.exec(t)) !== null) {
      const asAttrs = am[1]
      const body = am[3] ?? ''
      const asMime = attrOf(asAttrs, 'mimeType') ?? ''
      const asType = attrOf(asAttrs, 'contentType') ?? ''
      const asCodecs = attrOf(asAttrs, 'codecs')
      const lang = attrOf(asAttrs, 'lang')
      const asW = num(attrOf(asAttrs, 'width'))
      const asH = num(attrOf(asAttrs, 'height'))
      const repRe = /<(?:[\w.-]+:)?Representation\b([^>]*?)\/?>/gi
      let rm: RegExpExecArray | null
      while ((rm = repRe.exec(body)) !== null) {
        const ra = rm[1]
        const mime = attrOf(ra, 'mimeType') ?? asMime
        const type = (asType || mime.split('/')[0] || '').toLowerCase()
        const codecs = attrOf(ra, 'codecs') ?? asCodecs
        let kind: 'video' | 'audio'
        if (type === 'video' || mime.startsWith('video/')) kind = 'video'
        else if (type === 'audio' || mime.startsWith('audio/')) kind = 'audio'
        else continue
        if (/^(text|application)\//i.test(mime) && !/video|audio/.test(type)) continue
        out.push({
          kind,
          height: kind === 'video' ? (num(attrOf(ra, 'height')) ?? asH) : null,
          width: kind === 'video' ? (num(attrOf(ra, 'width')) ?? asW) : null,
          bandwidth: num(attrOf(ra, 'bandwidth')),
          codecs: codecs || null,
          url: baseUrl,
          headers,
          repId: attrOf(ra, 'id') ?? undefined,
          lang: lang || null
        })
      }
    }
  } catch {
    // jim
  }
  return sortVariants(dedupe(out))
}

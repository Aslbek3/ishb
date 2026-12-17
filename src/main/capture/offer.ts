import type { CaptureEntry, QualityAudio, QualityEntry, QualityOffer, QualityOption, QualityStart } from '../../shared/capture'
import { parseExpiry } from './grouping'
import type { DownloadAddRequest, DownloadTask } from '../../shared/download'

function host(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url.slice(0, 60)
  }
}

/** Taxminiy hajm: fayl — Content-Length; oqim — bandwidth × davomiylik / 8. */
function estimate(entry: CaptureEntry, bandwidth: number | null): number | null {
  if (entry.kind === 'file') return entry.contentLength
  if (bandwidth && entry.durationSec) return Math.round((bandwidth * entry.durationSec) / 8)
  return null
}

const videos = (e: CaptureEntry): CaptureEntry['variants'] => e.variants.filter((v) => v.kind === 'video')
const audios = (e: CaptureEntry): CaptureEntry['variants'] => e.variants.filter((v) => v.kind === 'audio')

/** Variant uchun shu so'rov bilan bir xil yuklash bormi (sifat oynasida "yuklab olingan" belgisi). */
export type DuplicateLookup = (req: DownloadAddRequest) => DownloadTask | undefined

export function toQualityEntry(e: CaptureEntry, lookup?: DuplicateLookup, title = '', pageUrl = ''): QualityEntry {
  const options: QualityOption[] = videos(e).map((v, idx) => {
    let existing: QualityOption['existing'] = null
    if (lookup) {
      const req = buildRequest(e, { tabId: e.tabId, entryId: e.id, optionIdx: idx, audioIdx: null, force: false }, title, pageUrl)
      const dup = req ? lookup(req) : undefined
      if (dup) existing = { taskId: dup.id, status: dup.status === 'done' ? 'done' : 'live' }
    }
    return { idx, height: v.height, codecs: v.codecs, bandwidth: v.bandwidth, estBytes: estimate(e, v.bandwidth), existing }
  })
  const auds: QualityAudio[] = audios(e).map((v, idx) => ({ idx, lang: v.lang ?? null, codecs: v.codecs }))
  return { id: e.id, kind: e.kind, host: host(e.url), drm: e.drm, contentLength: e.contentLength, expiresAt: e.kind === 'hls' ? (parseExpiry(e.url)?.expiresAtMs ?? null) : null, options, audios: auds }
}

/** Renderer'ga beriladigan taklif (sarlavhalar/cookie'siz). */
export function buildOffer(tabId: number, title: string, pageUrl: string, entries: CaptureEntry[], lookup?: DuplicateLookup): QualityOffer {
  return { tabId, title, pageUrl, entries: entries.map((e) => toQualityEntry(e, lookup, title, pageUrl)) }
}

/**
 * Tanlovdan to'liq `download:add` so'rovini quradi. Cookie/Referer/UA sarlavhalari FAQAT main'da, entry'dan olinadi —
 * renderer ularni ko'rmaydi.
 */
export function buildRequest(entry: CaptureEntry, sel: QualityStart, title: string, pageUrl: string): DownloadAddRequest | null {
  const vs = videos(entry)
  const v = vs[sel.optionIdx] ?? (vs.length === 0 ? null : undefined)
  if (v === undefined) return null
  const a = sel.audioIdx !== null ? audios(entry)[sel.audioIdx] : undefined
  const headers = { ...(v?.headers ?? entry.requestHeaders) }
  const base = {
    tabId: entry.tabId,
    source: 'net' as const,
    headers,
    title: title || host(entry.url),
    pageUrl,
    contentLength: entry.contentLength
  }
  if (entry.kind === 'file') return { ...base, url: entry.url, headers: { ...entry.requestHeaders }, kind: 'file', quality: null }
  if (entry.kind === 'dash') {
    return { ...base, url: entry.url, kind: 'dash', quality: { height: v?.height ?? null, bandwidth: v?.bandwidth ?? null, repId: v?.repId } }
  }
  return {
    ...base,
    url: entry.url,
    kind: 'hls',
    quality: { height: v?.height ?? null, bandwidth: v?.bandwidth ?? null, videoUrl: v?.url, audioUrl: a?.url }
  }
}

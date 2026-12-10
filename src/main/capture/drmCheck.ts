/** DRM aniqlash va playlist turini taxmin qilish (sof funksiyalar). */

const WIDEVINE_RE = /urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i
const FAIRPLAY_RE = /com\.apple\.streamingkeydelivery/i
const PLAYREADY_RE = /com\.microsoft\.playready/i
const SAMPLE_AES_RE = /METHOD\s*=\s*"?SAMPLE-AES[A-Z0-9-]*"?/i
const KEY_LINE_RE = /^#EXT-X-(?:SESSION-)?KEY:/i
const DASH_CP_RE = /<\s*(?:[\w.-]+:)?ContentProtection[\s>/]/i
const DASH_MP4PROT_RE = /urn:mpeg:dash:mp4protection/i

function clean(text: string): string {
  return typeof text === 'string' ? text.replace(/^﻿/, '') : ''
}

export function detectDrm(kind: 'hls' | 'dash', text: string): boolean {
  try {
    const t = clean(text)
    if (!t) return false
    if (kind === 'dash') return DASH_CP_RE.test(t) || DASH_MP4PROT_RE.test(t)
    for (const raw of t.split(/\r\n|\r|\n/)) {
      const line = raw.trim()
      if (!KEY_LINE_RE.test(line)) continue
      if (SAMPLE_AES_RE.test(line) || WIDEVINE_RE.test(line) || FAIRPLAY_RE.test(line) || PLAYREADY_RE.test(line)) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

export function looksLikeHlsMedia(text: string): boolean {
  return clean(text).includes('#EXTINF')
}

export function looksLikeHlsMaster(text: string): boolean {
  return clean(text).includes('#EXT-X-STREAM-INF')
}

import type { WebContents } from 'electron'

/** yt-dlp video sahifasi sifatida taniydigan mashhur saytlar (asosiy domen bo'yicha). */
const KNOWN_HOSTS = [
  'youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion.com', 'facebook.com', 'fb.watch', 'instagram.com', 'tiktok.com',
  'twitter.com', 'x.com', 'ok.ru', 'vk.com', 'vkvideo.ru', 'rutube.ru', 'twitch.tv', 'bilibili.com', 'reddit.com',
  'streamable.com', 'soundcloud.com', 'imdb.com', 'ted.com', 'coub.com', 'likee.video', 'kick.com'
]

/** Sahifa manzili video saytiga tegishlimi (subdomenlar bilan). */
export function isKnownVideoHost(url: string): boolean {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  return KNOWN_HOSTS.some((h) => host === h || host.endsWith('.' + h))
}

/** Sahifada video borligini ko'rsatuvchi belgilar: <video>/<audio>, og:video, player iframe, JSON-LD VideoObject. */
export const HINT_SCRIPT = `(() => {
  const q = (s) => document.querySelector(s)
  if (q('video, audio')) return true
  if (q('meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player"], meta[name="twitter:player:stream"]')) return true
  const t = q('meta[property="og:type"]')
  if (t && /video|movie|episode/i.test(t.getAttribute('content') || '')) return true
  for (const f of document.querySelectorAll('iframe[src]')) {
    if (/youtube|youtu\\.be|vimeo|dailymotion|rutube|player|embed|video|ok\\.ru|vk\\.com\\/video/i.test(f.getAttribute('src') || '')) return true
  }
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    if (/"VideoObject"/.test(s.textContent || '')) return true
  }
  return false
})()`

/** Sahifa video sahifasiga o'xshaydimi (yt-dlp urinishi mantiqiymi). Aniqlab bo'lmasa true: foydalanuvchini bekorga to'smaymiz. */
export async function pageLooksLikeVideo(wc: WebContents): Promise<boolean> {
  if (wc.isDestroyed()) return true
  if (isKnownVideoHost(wc.getURL())) return true
  try {
    return (await Promise.race([
      wc.executeJavaScript(HINT_SCRIPT, false),
      new Promise((resolve) => setTimeout(() => resolve(true), 3000))
    ])) === true
  } catch {
    return true
  }
}

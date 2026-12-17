/**
 * Reklama/tracker ro'yxati — shu faylni tahrirlang.
 * domains: host (va uning barcha subdomenlari) bloklanadi.
 * urlPatterns: to'liq URL ichida uchrasa bloklanadigan qismlar (kichik harflarda).
 */
export const blockedDomains: string[] = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagservices.com',
  'adservice.google.com',
  'adnxs.com',
  'adsrvr.org',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'criteo.net',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'amazon-adsystem.com',
  'scorecardresearch.com',
  'quantserve.com',
  'hotjar.com',
  'mc.yandex.ru',
  'an.yandex.ru',
  'yandexadexchange.net',
  'mgid.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'exoclick.com',
  'juicyads.com',
  'adsterra.com',
  'ad.mail.ru',
  'facebook.net',
  'connect.facebook.net',
  // katta yoshdagilar saytlari va pop/push reklama tarmoqlari
  'trafficjunky.net',
  'trafficfactory.biz',
  'trafficstars.com',
  'tsyndicate.com',
  'realsrv.com',
  'exosrv.com',
  'magsrv.com',
  'exdynsrv.com',
  'clickadu.com',
  'hilltopads.net',
  'adcash.com',
  'a-ads.com',
  'ad-maven.com',
  'admaven.com',
  'richads.com',
  'plugrush.com',
  'adspyglass.com',
  'ero-advertising.com',
  'bidgear.com',
  'zeropark.com',
  'clickaine.com',
  'onclickads.net',
  'onclkds.com',
  'pushhouse.io',
  'pushwhy.com',
  'adskeeper.com',
  'revcontent.com',
  'bannerconnect.net',
  'adform.net',
  'smartadserver.com',
  'advertising.com',
  'moatads.com',
  'adtng.com',
  'adtech.de',
  'popunder.net',
  'go.oclasrv.com',
  'syndication.realsrv.com',
  // qo'shimcha reklama/tracker tarmoqlari (o'zbek/rus saytlarida keng uchraydi)
  'adfox.ru',
  'yabs.yandex.ru',
  'awaps.yandex.net',
  'adriver.ru',
  'tns-counter.ru',
  'top-fwz1.mail.ru',
  'top.mail.ru',
  'relap.io',
  'adhigh.net',
  'begun.ru',
  'directadvert.ru',
  'marketgid.com',
  'lentainform.com',
  'teads.tv',
  'casalemedia.com',
  'indexww.com',
  'sharethrough.com',
  'smaato.net',
  'yieldmo.com',
  'bidswitch.net',
  'adsymptotic.com',
  'servedby-buysellads.com',
  'pushengage.com',
  'rtbhouse.com',
  'zedo.com',
  'serving-sys.com',
  'mookie1.com',
  'everesttech.net',
  'ads.yahoo.com',
  'ads.twitter.com',
  'analytics.twitter.com',
  'static.ads-twitter.com',
  'ads.linkedin.com',
  'adsafeprotected.com',
  'doubleverify.com',
  'chartbeat.net',
  'mxpnl.com',
  'bounceexchange.com',
  'tubecorporate.com',
  'adxxx.net',
  'xlviiirdr.com',
  'xlirdr.com',
  'adsco.re',
  'dtscout.com'
]

/**
 * Hech qachon bloklanmaydigan asosiy domenlar (video saytlar va ularning CDN'lari buzilmasligi uchun).
 * Ro'yxatga tasodifan tushib qolsa ham shu yerdagi domen (va subdomenlari) bloklanmaydi.
 */
export const safeDomains: string[] = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'ytimg.com',
  'googlevideo.com',
  'vimeo.com',
  'vimeocdn.com',
  'dailymotion.com',
  'dmcdn.net',
  'twitch.tv',
  'ttvnw.net',
  'jwplatform.com',
  'jwpcdn.com',
  'akamaihd.net',
  'cloudfront.net',
  'fastly.net'
]

/** Tarmoq so'rovi (rasm/skript) emas, media oqimi bo'lsa manzil naqshlari qo'llanmaydi */
const MEDIA_PATH = /\.(m3u8|mpd|mp4|webm|m4s|m4v|m4a|mp3|ts|aac|mkv|mov)$/i

const hostIn = (host: string, list: string[]): boolean => list.some((d) => host === d || host.endsWith(`.${d}`))

function pathOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * So'rov bloklansinmi (sof funksiya).
 * - mainFrame hech qachon bloklanmaydi.
 * - Xavfsiz domenlar hech qachon bloklanmaydi.
 * - Domen ro'yxati: so'rov manzili yoki uning subdomeni mos kelsa; AGAR sahifaning o'zi (initiator/referrer) shu domenda
 *   bo'lsa (birinchi tomon, `$third-party` mantig'i) bloklanmaydi.
 * - Manzil naqshlari faqat media bo'lmagan so'rovlarga va uchinchi tomon so'rovlariga (initiator noma'lum bo'lsa — hammasiga).
 */
export function isBlockedRequest(rawUrl: string, resourceType: string, initiatorUrl?: string): boolean {
  if (resourceType === 'mainFrame') return false
  const url = rawUrl.toLowerCase()
  const host = hostOf(url)
  if (!host) return false
  if (hostIn(host, safeDomains)) return false
  const pageHost = initiatorUrl ? hostOf(initiatorUrl) : null
  const sameParty = (h: string): boolean => !!pageHost && (pageHost === h || pageHost.endsWith(`.${h}`) || h.endsWith(`.${pageHost}`))
  const domain = blockedDomains.find((d) => host === d || host.endsWith(`.${d}`))
  if (domain) return !(pageHost && sameParty(domain))
  if (resourceType === 'media' || MEDIA_PATH.test(pathOf(url))) return false
  if (!urlPatterns.some((p) => url.includes(p))) return false
  // naqsh: birinchi tomon so'rovi (sahifaning o'z domeni) bloklanmaydi
  return !(pageHost && (pageHost === host || pageHost.endsWith(`.${host}`) || host.endsWith(`.${pageHost}`)))
}


export const urlPatterns: string[] = ['/adserver/', '/pagead/', '/banners/ads', 'popunder', 'pop-under', '/ad-server', 'adsbygoogle.js', '/pushnotification', '/push-notification', 'push_ads', '/pushads']

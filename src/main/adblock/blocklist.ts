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
  'googletagmanager.com',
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
  'connect.facebook.net'
]

export const urlPatterns: string[] = ['/adserver/', '/pagead/', '/banners/ads', 'popunder', 'pop-under']

/** Sahifadagi reklama bloklarini yashiruvchi ehtiyotkor CSS (noto'g'ri ishlashni oldini olish uchun selektorlar tor). */
export const COSMETIC_CSS = [
  'ins.adsbygoogle',
  '[id^="google_ads_"]',
  '[id^="div-gpt-ad"]',
  'iframe[src*="doubleclick.net"]',
  'iframe[src*="googlesyndication.com"]',
  'iframe[src*="exoclick"]',
  'iframe[src*="trafficjunky"]',
  'iframe[src*="realsrv.com"]',
  'iframe[src*="magsrv.com"]',
  'iframe[src*="juicyads"]',
  'iframe[src*="adsterra"]',
  'iframe[src*="clickadu"]',
  '[class*="adsbygoogle"]',
  '[data-ad-slot]',
  '[id*="exo-"][id*="zone"]'
].join(',\n') + ' { display: none !important; }'

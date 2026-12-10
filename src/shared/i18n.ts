export type Lang = 'uz' | 'ru'

const uz = {
  'app.name': 'Oqim',
  'app.tagline': 'Video yuklagich brauzer',
  'nav.back': 'Orqaga',
  'nav.forward': 'Oldinga',
  'nav.reload': 'Yangilash',
  'nav.addressPlaceholder': 'Manzil kiriting yoki qidiring',
  'tab.new': 'Yangi tab',
  'tab.close': 'Tabni yopish',
  'tab.untitled': 'Nomsiz',
  'tab.loading': 'Yuklanmoqda',
  'nav.translate': 'Tarjima qilish',
  'nav.translate.uz': 'O‘zbekchaga tarjima',
  'nav.translate.ru': 'Ruschaga tarjima',
  'nav.translate.en': 'Inglizchaga tarjima',
  'translate.uz': 'UZ',
  'translate.ru': 'RU',
  'translate.en': 'EN',
  'bookmark.add': 'Xatcho‘pga qo‘shish',
  'bookmark.remove': 'Xatcho‘pdan olib tashlash',
  'bookmark.bar': 'Xatcho‘plar paneli',
  'bookmark.empty': 'Xatcho‘plar yo‘q',
  'capture.found': 'Video topildi',
  'capture.none': 'Video topilmadi',
  'download.start': 'Yuklash',
  'download.cancel': 'Bekor qilish',
  'download.done': 'Yuklab olindi',
  'download.history': 'Tarix',
  'settings.title': 'Sozlamalar',
  'settings.language': 'Til',
  'settings.downloadDir': 'Yuklash papkasi',
  'error.NO_INTERNET': 'Internet aloqasi yo‘q',
  'error.SITE_UNSUPPORTED': 'Bu sayt qo‘llab-quvvatlanmaydi',
  'error.DRM_PROTECTED': 'Video DRM bilan himoyalangan, yuklab bo‘lmaydi',
  'error.FFMPEG_FAIL': 'Videoni qayta ishlashda xatolik',
  'error.TOKEN_EXPIRED': 'Havola muddati tugagan, sahifani yangilang',
  'error.DISK_FULL': 'Diskda joy yetarli emas',
  'error.CANCELLED': 'Bekor qilindi',
  'capture.button': 'Yuklash',
  'capture.protected': 'Himoyalangan',
  'capture.title': 'Sifatni tanlang',
  'capture.close': 'Yopish',
  'capture.video': 'Video',
  'capture.audio': 'Audio',
  'capture.original': 'Asl fayl',
  'capture.unknownQuality': 'Noma‘lum sifat',
  'capture.drmNote': 'Bu video DRM bilan himoyalangan, yuklab bo‘lmaydi',
  'capture.noVariants': 'Sifatlar ro‘yxati topilmadi',
  'capture.segments': 'segment',
  'capture.innerPlayer': 'Ichki playerda video bor',
  'unit.mb': 'MB',
  'unit.mbps': 'Mb/s',
  'unit.kbps': 'kb/s',
  'error.page.title': 'Sahifani ochib bo‘lmadi',
  'error.page.retry': 'Qayta urinish',
  'error.page.dns': 'Sayt manzili topilmadi. Manzilni tekshiring yoki internetni qayta ulang.',
  'error.page.timeout': 'Sayt javob bermadi. Birozdan so‘ng qayta urinib ko‘ring.',
  'error.page.generic': 'Sahifani yuklashda xatolik yuz berdi.'
} as const

export type I18nKey = keyof typeof uz

type Dict = Record<I18nKey, string>

// Ruscha tarjimalar keyinroq to'ldiriladi; bo'sh qiymat uz'ga qaytadi.
const ru: Dict = Object.fromEntries(Object.keys(uz).map((k) => [k, ''])) as Dict

export const dictionaries: Record<Lang, Dict> = { uz, ru }

export function t(lang: Lang, key: I18nKey): string {
  return dictionaries[lang][key] || dictionaries.uz[key]
}

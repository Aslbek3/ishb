# Oqim: ishlar holati (2026-12-12)

## Qilingan
- **Brauzer qobig'i:** tablar, manzil satri, xatcho'plar, ichki sahifalar (`oqim://downloads|history|settings|player`), Uy tugmasi, bosh sahifa Google.
- **Ushlash:** tarmoq va sahifa bo'yicha mp4/webm, HLS, DASH, sifatlar, DRM aniqlash; overlay tugmasi va sifat oynasi.
- **Yuklash:** 16 oqimli Range, HLS/DASH, pauza/davom/bekor, 3 parallel vazifa, tarix, indikator.
- **Zaxira dvigatel:** ffmpeg bloklansa yt-dlp native + mux.js; probe, banner, `engineMode` sozlamasi.
- **yt-dlp sayt orqali urinish:** `-F` formatlar, pleylist, cookie (faqat shu sayt, vaqtinchalik fayl), xato xaritasi.
- **Ichki pleyer va fayl ko'rish:** Yuklashlar sahifasida "Ko'rish / Papka / Tashqi", katta pleyer.
- **Reklama bloklash:** kengaytirilgan domen ro'yxati, sahifadagi reklama bloklarini yashirish (CSS), ruxsatlar (bildirishnoma, geolokatsiya va h.k.) sukut bo'yicha rad etiladi, Sozlamalarda yoqish/o'chirish.
- **Tarjima:** sahifaning o'zida (Google Translate xizmati), UZ/RU/EN + "Asl" qaytarish. example.com da haqiqiy oynada tekshirildi.
- **Sayt tarixi:** alohida (qidiruv, kunlar bo'yicha, o'chirish, tozalash) + yuklamalar tarixi.
- **UI kattalashtirildi:** chrome, sifat oynasi (640px), sozlamalar kartalari, sahifalar markazda.
- **Brendlash:** belgi (navy, play + strelka), `.ico`, NSIS ikonkalari, AppUserModelId.
- **Yuklash papkasi:** `Videos\Oqim`, avtomatik yaratiladi, tanlash saqlanadi.
- **O'rnatuvchi:** NSIS, admin talab qilmaydi, yorliqlar; o'rnatilgan ilovada tekshirildi (birinchi ochilish, webm va HLS yuklash, tarix, papka ochish).
- **CI va reliz:** `build`, `fallback-only`, `release` joblari; `v0.1.0` relizi chiqdi.
- **Tuzatilgan xatolar:** ffmpeg yo'lida webm yiqilishi, fayl nomida ikki kengaytma, yiqilganda `.part` qolishi, deterministik testlar (`engineMode=js`, `e2e-probe`).
- **Tekshiruvlar (oxirgi):** typecheck, lint, `npm test` 90/90, `e2e`, `e2e-ytdlp`, `e2e-fallback`, `e2e-ui` o'tdi; `e2e-probe` SKIP (bu kompyuterda ffmpeg bloklanmagan).

## Qilinmagan / ochiq
- **Yangi o'rnatuvchi relizi:** GitHub'dagi `v0.1.0` eski kodni olgan. Yangi reliz uchun `v0.1.1` tegi kerak (foydalanuvchi aytganda).
- **`npm run test:repeat` (20 marta):** foydalanuvchi buyrug'ini kutadi, yangi deterministik tuzilmada hali yurgizilmagan.
- **Yangi UI ko'zda tekshirilmagan** (skrinshot olinmagan, faqat testlar).
- **ffmpeg banneri o'rnatilgan ilovada tekshirilmadi** (OS hozir bloklamayapti).
- **Pleyerda fayl hajmi yo'q** (`HistoryItem` da `size` maydoni kerak).
- **Sayt tarixidagi yozuvga bosish** faol tabni almashtiradi (yangi tabda ochilmaydi).
- **Tarjima:** sarlavha va placeholder atributlari tarjima qilinmaydi; sahifa matnni qayta yozsa asl matn ko'rinadi.
- **O'rnatuvchi imzolanmagan** (SmartScreen ogohlantirishi mumkin); avtomatik yangilanish yo'q.
- **Ruscha tarjima** (i18n `ru`) bo'sh, o'zbekchaga qaytadi.
- **macOS/Linux** qo'llab-quvvatlanmaydi.
- **O'rnatilgan ilovani tekshiruv skriptlari** (`verify-installed`, `verify-hls`) repoga qo'shilmagan.
- `Videos\Oqim` da sinov fayllari qoldi (qo'lda o'chirish kerak).

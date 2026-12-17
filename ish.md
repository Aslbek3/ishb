# Oqim: ishlar holati (2026-12-17)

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

## Brauzer qismi puxtalandi (2026-12-17)
- **Manzil satri tavsiyalari:** `src/main/shell/suggest.ts` (sof, test: `test/unit/suggest.test.mjs`), alohida shaffof `suggest` ko'rinishi (`pages/SuggestPage.tsx`), manba: sayt tarixi + xatcho'plar + Google qidiruvi; strelkalar/Enter/Esc.
- **Sahifa o'ng tugma menyusi:** `src/main/shell/menus.ts` (sof shablon + test); havola, rasm, tanlangan matn, orqaga/oldinga/yangilash, tarjima (UZ), "Videoni yuklash" (ushlangan bo'lsa sifat oynasi, bo'lmasa yt-dlp sayt orqali).
- **Tablar:** o'ng tugma menyusi (qayta yuklash, nusxa, boshqalarni yopish, yopish), bo'sh joyda (yangi tab, maxfiy tab, yopilganini qayta ochish), sudrab joyini almashtirish, sessiyani tiklash (`userData/session.json`, `Settings.restoreSession`, standart true; `OQIM_TEST=1` da o'chiq; sozlama interfeysi hali yo'q).
- **Maxfiy tab:** `persist:`siz `oqim-incognito` partition, tarix/xatcho'pga yozilmaydi, oxirgi maxfiy tab yopilganda cookie/kesh tozalanadi. **Cheklov:** maxfiy tabda video ushlash (CaptureService) o'chirilgan; "Sayt orqali" ishlaydi (cookie asosiy session'dan olinadi, maxfiy tabniki emas).
- **Reklama bloklash:** ro'yxat kengaytirildi, `googletagmanager.com` olib tashlandi, birinchi tomon (`$third-party`) mantig'i, xavfsiz domenlar (YouTube/Vimeo...), media so'rovlariga manzil naqshlari qo'llanmaydi; test `test/unit/adblock.test.mjs`.
- **Xavfsizlik:** manzil satri faqat http/https/about:blank/oqim:// (javascript:, data:, file: va h.k. rad), sahifa navigatsiyasi (`will-navigate`/`will-redirect`) shunday cheklangan, mailto:/tel: faqat foydalanuvchi harakatidan keyin tizim ilovasida; test `test/unit/urls.test.mjs`.

## Yuklash barqarorligi va takror yuklash (2026-12-17)
- 429/503/403: `Retry-After`, jitterli eksponensial kutish, ulanishlar 16→8→4→2→1 (`src/main/download/throttle.ts`); bir saytga ko'pi bilan 2 faol vazifa, 429 dan keyin 60 s sovutish.
- Ixtiyoriy tezlik cheklovi (Sozlamalar, standart o'chiq). ffmpeg orqali HLS/DASH da cheklov ishlamaydi.
- Takror yuklashni oldini olish (`src/main/download/dedupe.ts`): bir xil URL yoki bir xil sahifa+yo'l+sifat bo'lsa (imzolangan havola o'zgargan bo'lsa ham) sifat oynasida "Yuklab olingan" belgisi, "Ko'rish" (pleyer) va "Baribir yuklash". Diskdan o'chirilgan fayl takror hisoblanmaydi.
- Xato kodlari: `TOOL_FAIL` (yt-dlp/ffmpeg ishlamadi), `HTTP_429`; "sayt qo'llab-quvvatlanmaydi" endi faqat haqiqatan shunday bo'lganda.
- Oddiy mp4/webm yt-dlp yuklanmaguncha kutmaydi; vositalar bo'lmasa ffmpeg'siz saqlanadi.
- Interfeys faqat o'zbekcha (`Lang = 'uz'`); ruscha olib tashlandi (sahifa tarjimasi UZ/RU/EN qoladi).
- E2E testlar uchun yt-dlp/ffmpeg: `OQIM_TEST_BINDIR` yoki repo ichidagi `.test-bin/` (gitignore'da); bo'lmasa SKIP.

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

## Ichki pleyer (src/renderer/src/player/, src/main/player/, src/shared/player.ts)
- Qilindi: o'z boshqaruv paneli, siljitish (buferlangan qism, hover vaqt), tezlik, ovoz, PiP, kadr PNG, to'liq ekran (CSS + qobiq), klaviatura, eslab qolish (userData/player.json: ovoz/tezlik/oxirgi joy), pleylist + avto-keyingi, subtitr (.srt/.vtt/.ass → VTT, avtomatik topish), fayl ochish/sudrab tashlash (token), .ts/.mkv/... → vaqtincha mp4 (ffmpeg, bekor qilinadi).
- Muhim tuzatish: oqim-media protokoli endi Range'ni o'zi bajaradi (net.fetch(file://) Range'ni e'tiborsiz qoldirardi — siljitish ishlamasdi).
- Qilinmagan: Windows'da qo'lda tekshirilmagan; subtitr faylini sudrab tashlash yo'q; ovoz yo'li tanlash yo'q.

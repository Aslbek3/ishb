# Oqim

Electron brauzer: sahifadagi videoni aniqlaydi (ushlash) va yuklab oladi (yt-dlp + ffmpeg).
Paket ID: `uz.oqim.app`. Til: TypeScript (strict). Skelet: electron-vite (react-ts) + electron-builder.

## Hujjatlar (avval o'qi)
- `MALUMOT.md` — buyruqlar, yo'llar, muhit o'zgaruvchilari, dvigatel rejimlari, push va reliz tartibi, test portlari
- `ish.md` — qilingan va qilinmagan ishlar (har bosqichdan keyin yangila)

## Papka tuzilishi
- `src/main/` — asosiy jarayon (oyna, tab, IPC, JSON store)
- `src/main/capture/` — ushlash: netSniffer (tarmoq), drmCheck, variants (sifatlar), overlay (tugma); hook: `src/preload/captureHook.ts`
- `src/main/download/` — yuklash: queue (navbat, 3 faol), ranged/fileJob (16 Range), streamJob (ffmpeg), finalize; `src/main/bin/manage.ts` — yt-dlp/ffmpeg/ffprobe
- `src/main/ytdlp/` — ushlanmagan sahifa zaxirasi: to'liq manzil yt-dlp'ga (cookies: eTLD+1, Netscape, `userData/tmp/cookies-<jobId>.txt`, vazifa tugagach o'chadi), `-F` parse, xato xaritasi
- `src/preload/` — preload skriptlar (faqat kerakli API `window.oqim` orqali)
- `src/renderer/` — UI (React). Bitta bundle, `?page=` bilan: `chrome` (tab/toolbar), `downloads|history|settings|player` (ichki tablar, `oqim://`), `modal` (sifat oynasi, birinchi ochilish), `indicator` (pastki burchak). Cookie/sarlavhalar renderer'ga berilmaydi: `quality:start` main'da quriladi (`capture/offer.ts`)
- `src/shared/` — tiplar, `i18n.ts`, `errors.ts`
- `assets/` — belgi, ikonkalar; `build/` — electron-builder resurslari

## Asosiy qoidalar
- Xavfsizlik: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Preload'da faqat kerakli API.
- UA tozalash: User-Agent'dan `Electron/x` va ilova nomi olib tashlanadi (`src/main/ua.ts`).
- DRM aylanib o'tilmaydi: himoyalangan video uchun `DRM_PROTECTED` xatosi qaytariladi.
- Foydalanuvchiga ko'rinadigan barcha matn `src/shared/i18n.ts` orqali (uz to'liq, ru bo'sh kalitlar).
- Xato kodlari faqat `src/shared/errors.ts` dan.
- Native modul yo'q (better-sqlite3 va sh.k.). Sozlamalar/tarix — userData ichida JSON.
- yt-dlp va ffmpeg o'rnatuvchiga qo'shilmaydi; ular userData'ga yuklanadi.

## Buyruqlar
- `npm run dev` — ishlab chiqish rejimi
- `npm run build` — typecheck + electron-vite build
- `npm run build:win` — Windows x64 NSIS o'rnatuvchi
- `npm run lint` — ESLint
- `npm test` — unit testlar; `npm run test:e2e` — Electron + test/server.mjs (build kerak)
- `npm run typecheck` — tiplarni tekshirish

## Ish tartibi
**Har bosqichdan keyin `npm run typecheck` o'tkaz.** Xato bo'lsa, keyingi bosqichga o'tishdan oldin tuzat.

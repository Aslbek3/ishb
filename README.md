# Oqim

Windows uchun video yuklagich brauzer (Electron + React + TypeScript). Sahifadagi videoni o'zi aniqlaydi va yuklab oladi.

## O'rnatish (tayyor .exe)
`Oqim-Setup-<versiya>.exe` ni **[Releases sahifasidan](https://github.com/Aslbek3/ishb/releases)** oling
(har `v*` tegi uchun avtomatik yig'iladi). O'rnatuvchi administrator huquqini talab qilmaydi:
ilova `%LOCALAPPDATA%\Programs\Oqim` ga o'rnatiladi, Ish stoli va Start menyusida yorliq yaratiladi.
Har commit uchun yig'ilgan o'rnatuvchi — GitHub Actions → `build` → Artifacts (`Oqim-Setup`, 14 kun).

> O'rnatuvchi imzolanmagan, shuning uchun Windows SmartScreen ogohlantirishi mumkin ("Qo'shimcha ma'lumot" → "Baribir ishga tushirish").

## Nima qilingan
- **Brauzer qobig'i:** tablar, manzil satri, xatcho'plar, tarjima (UZ/RU/EN), reklama bloklash.
- **Ushlash:** tarmoq va sahifa (DOM, MSE, iframe) bo'yicha mp4/webm, HLS (m3u8), DASH (mpd); sifatlar va taxminiy hajm. DRM aniqlanadi.
- **Yuklash:** 16 oqimli Range, HLS/DASH, pauza/davom/bekor, 3 ta parallel vazifa, tarix, ichki pleyer.
- **Sayt orqali urinish (yt-dlp):** hech narsa ushlanmasa (yoki toolbar'dagi ⤓ tugmasi) sahifaning to'liq manzili yt-dlp'ga beriladi: formatlar ro'yxati, pleylist, sessiya cookie'lari (faqat shu saytning, vaqtinchalik faylda; vazifa tugagach o'chadi).
- **Zaxira rejim:** ffmpeg ishlamasa yt-dlp (native) + mux.js bilan H.264/AAC videolar mp4 ga o'tkaziladi.
- Birinchi ochilishda mas'uliyat haqida eslatma chiqadi.
- Standart yuklash papkasi: `Videos\Oqim` (yo'q bo'lsa yaratiladi); Sozlamalardan o'zgartiriladi.

## Cheklovlar
- **DRM** (Widevine, FairPlay va h.k.) aylanib o'tilmaydi: bunday video yuklanmaydi.
- Faqat **Windows x64**. macOS/Linux yig'ilmaydi va sinalmagan.
- O'rnatuvchi **imzolanmagan**; avtomatik yangilanish yo'q.
- Interfeys faqat o'zbekcha (sahifalarni UZ/RU/EN ga tarjima qilish ishlaydi).
- Ba'zi saytlar (kirish talab qiladiganlar, tez-tez o'zgaradiganlar) yt-dlp orqali ham yuklanmasligi mumkin; kirish kerak bo'lsa "Saytni ochish" tugmasi chiqadi.
- Ichki pleyer: tezlik, subtitr, pleylist, joyni eslab qolish, PiP; .ts/.mkv kabilar ffmpeg bilan ochiladi (ffmpeg ishlamasa tashqi pleyer tugmasi chiqadi).

## ffmpeg bloklanishi
yt-dlp, ffmpeg va ffprobe o'rnatuvchiga **qo'shilmaydi**: birinchi ishga tushishda `%APPDATA%\oqim` ga yuklanadi.
Ba'zi kompyuterlarda **Windows Application Control / Smart App Control / korporativ siyosat** `ffmpeg.exe` yoki `ffprobe.exe`
ni ishga tushirishga yo'l qo'ymaydi (ba'zan faqat bittasini va vaqt-vaqti bilan). Ilova buni ishga tushganda tekshiradi:
- ishlasa — oddiy yo'l (ffmpeg bilan birlashtirish);
- bloklangan bo'lsa — **zaxira rejim** va ekranda banner: *"ffmpeg ishlamaydi, zaxira rejim. HEVC videolar mp4 bo'lmaydi."*
  H.264+AAC videolar mp4 bo'ladi, HEVC kabilar `.ts` bo'lib qoladi; video+audio alohida bo'lgan yt-dlp formatlari tanlanmaydi.

Siyosat ilova tomonidan aylanib o'tilmaydi. Rejimni Sozlamalardan majburlash mumkin: avto / faqat JS (ffmpeg'siz) / majburan ffmpeg.

## Ishlab chiqish
```bash
npm ci
npm run dev
```
| Buyruq | Vazifa |
| --- | --- |
| `npm run typecheck` / `npm run lint` | Tiplar / ESLint |
| `npm test` | Unit va integratsiya testlari |
| `npm run test:e2e` | Electron e2e (build kerak) |
| `npm run test:repeat` | Barqarorlik: 20 marta takrorlash (pass/skip/fail alohida) |
| `npm run build:win` | Windows x64 o'rnatuvchi (NSIS) → `dist/` |

CI: `.github/workflows/build.yml` (windows-latest, haqiqiy ffmpeg). Tuzilma va qoidalar: [CLAUDE.md](CLAUDE.md).

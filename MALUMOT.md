# Oqim: kerakli ma'lumotlar

## Loyiha
- Ilova: **Oqim** (`uz.oqim.app`), Windows x64 uchun video yuklagich brauzer. Electron 39 + electron-vite 6 + React 19 + TypeScript (strict).
- Papka: `video-yuklagich/oqim`. Repo: https://github.com/Aslbek3/ishb (`main`). Tuzilma va qoidalar: `CLAUDE.md`.
- Mahalliy Node v26; CI da Node 24 (global WebSocket va `.ts` import uchun).

## Buyruqlar
| Buyruq | Vazifa |
| --- | --- |
| `npm run dev` | ishlab chiqish |
| `npm run typecheck` / `npm run lint` | tiplar / ESLint |
| `npm test` | unit + integratsiya (`node --test`, vitest emas); bitta fayl: `node --test test/<fayl>.mjs` |
| `npm run build` | typecheck + electron-vite build (`out/`) |
| `node test/e2e*.mjs` | Electron e2e (avval build): `e2e`, `e2e-ui`, `e2e-ytdlp`, `e2e-fallback`, `e2e-probe`, `e2e-app` (tablar, maxfiy tab, tavsiyalar, sessiya, pleyer, takror yuklash, tezlik; yt-dlp kerak emas; Linuxda `xvfb-run -a node test/e2e-app.mjs`) |
| `node scripts/ensure-electron.mjs` | Electron binari yo'q bo'lsa (`npm ci --ignore-scripts`, `.npmrc` dagi npmmirror bloklangan) GitHub/npmmirror orqali yuklaydi; `npm run dev` va `test:e2e` oldidan avtomatik |
| `npm run test:repeat` | barqarorlik, 20 marta (faqat so'ralganda yurgiziladi) |
| `npx electron-builder --win nsis --x64 --publish never` | o'rnatuvchi `dist/Oqim-Setup-<versiya>.exe` |
| `node scripts/make-icons.mjs` | belgini qayta yasaydi (`assets/icon.png`, `build/icon.png`, `build/icon.ico`) |

## Muhim yo'llar va muhit
- Sozlamalar/tarix: `%APPDATA%\oqim` (settings.json, history, `browse-history.json`, `engine.json`). yt-dlp/ffmpeg/ffprobe shu yerga yuklanadi, o'rnatuvchiga qo'shilmaydi.
- Standart yuklash papkasi: `Videos\Oqim` (ishga tushganda yaratiladi; Sozlamalarda o'zgartiriladi).
- O'rnatish: `%LOCALAPPDATA%\Programs\Oqim` (admin kerak emas), Ish stoli va Start menyusida yorliq.
- Muhit o'zgaruvchilari: `OQIM_TEST=1` (testlarda birinchi ochilish oynasi o'chadi, yangi tab `about:blank`), `OQIM_BIN_DIR` (binarlar papkasi), `OQIM_SIMULATE_BLOCKED=1` (eski, probe'ni bloklangan deb hisoblaydi), `OQIM_TEST_BINDIR`/`OQIM_TEST_YTDLP` (CI/test binarlari; berilmasa repodagi `.test-bin/`, yo'q bo'lsa testlar SKIP).

## Dvigatel
- `engineMode`: `auto` | `js` (ffmpeg'siz) | `ffmpeg`. Auto da ishga tushganda probe: ffmpeg/ffprobe ishlamasa zaxira rejim (yt-dlp native + mux.js), banner chiqadi.
- Zaxira rejimda H.264+AAC mp4 bo'ladi, HEVC `.ts` qoladi. Oddiy webm hamma rejimda `.webm` bo'lib saqlanadi.
- **Windows Application Control** ffmpeg/ffprobe (ba'zan o'rnatuvchi)ni vaqti-vaqti bilan bloklaydi. Siyosat aylanib o'tilmaydi.
- DRM aylanib o'tilmaydi (`DRM_PROTECTED`).
- Saytlar 429/403 bersa yuklash o'zi sekinlashadi (ulanishlar kamayadi); Sozlamalarda ixtiyoriy tezlik cheklovi bor (standart o'chiq).
- Bir xil video qayta yuklanmaydi: sifat oynasi "Yuklab olingan" deydi va pleyerda ochadi.

## Reliz va push tartibi
1. Loyihani `ishb` klonga `robocopy /MIR` bilan sinxronla (`node_modules out dist release .git .test-build .test-build-ytdlp .run .artifacts .vscode` va `*.exe *.log *.tsbuildinfo` chiqarib). PowerShell'dan yurgiz: Git Bash `/MIR` ni yo'lga aylantiradi.
2. `git add -A`, commit (oxirida `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git push origin main`.
3. Reliz: `v*` tegi (`git tag v0.1.x && git push origin v0.1.x`) CI da `build` + `fallback-only` o'tgach `release` jobini ishga tushiradi va `Oqim-Setup-*.exe` ni GitHub Releases ga qo'yadi.
- CI: `.github/workflows/build.yml` (windows-latest, Node 24, choco ffmpeg + yt-dlp).

## Test eslatmalari
- E2E CDP portlari: 9335 (fallback), 9338/9339 (ytdlp), 9340 (probe), 9350 (o'rnatilgan ilovani tekshirish).
- Exit kodi 3 = SKIP (masalan, OS ffmpeg'ni bloklamayapti).
- `*.ps1` skriptlar bu kompyuterda siyosat bilan o'chirilgan; skriptlar Node (`.mjs`) da yoziladi.

## Ish tugagach
- Har ish tugagach o'rnatuvchi qayta yig'iladi va ish stolidagi ilova avtomatik yangilanadi: `npx electron-builder --win nsis --x64 --publish never` keyin `dist\Oqim-Setup-<versiya>.exe /S`. Ilova ochiq bo'lsa, avval foydalanuvchi yopadi (jarayonni nomi bilan o'ldirmang).

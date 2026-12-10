/** Toza Chrome UA: "Electron/x" va ilova nomi yo'q, Chromium versiyasiga mos. */
export function buildChromeUserAgent(): string {
  const major = (process.versions.chrome ?? '120').split('.')[0]
  const platform =
    process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : process.platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64'
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

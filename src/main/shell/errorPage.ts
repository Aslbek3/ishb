import { t, type Lang, type I18nKey } from '../../shared/i18n'

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

const NET_ERRORS: Record<string, I18nKey> = {
  ERR_INTERNET_DISCONNECTED: 'error.NO_INTERNET',
  ERR_NETWORK_CHANGED: 'error.NO_INTERNET',
  ERR_NAME_NOT_RESOLVED: 'error.page.dns',
  ERR_NAME_RESOLUTION_FAILED: 'error.page.dns',
  ERR_CONNECTION_TIMED_OUT: 'error.page.timeout',
  ERR_TIMED_OUT: 'error.page.timeout'
}

export function errorPageUrl(lang: Lang, failedUrl: string, errorName: string): string {
  const key = NET_ERRORS[errorName] ?? 'error.page.generic'
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(t(lang, 'error.page.title'))}</title>
<style>body{font-family:system-ui,sans-serif;background:#f7f7f8;color:#222;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.box{max-width:480px;padding:32px}h1{font-size:22px;margin:0 0 12px}p{color:#555;line-height:1.5;word-break:break-all}
small{color:#999}a{display:inline-block;margin:16px 0;padding:10px 20px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none}</style></head>
<body><div class="box"><h1>${esc(t(lang, 'error.page.title'))}</h1><p>${esc(t(lang, key))}</p><p><small>${esc(failedUrl)}</small></p>
<a href="${esc(failedUrl)}">${esc(t(lang, 'error.page.retry'))}</a><br><small>${esc(errorName)}</small></div></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

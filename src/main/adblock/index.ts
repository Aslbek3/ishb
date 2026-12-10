import { blockedDomains, urlPatterns } from './blocklist'

function hostBlocked(host: string): boolean {
  return blockedDomains.some((d) => host === d || host.endsWith(`.${d}`))
}

/** So'rov reklama/tracker ro'yxatiga tushsa true (mainFrame hech qachon bloklanmaydi). */
export function isBlocked(rawUrl: string, resourceType: string): boolean {
  if (resourceType === 'mainFrame') return false
  try {
    const url = rawUrl.toLowerCase()
    return hostBlocked(new URL(url).hostname) || urlPatterns.some((p) => url.includes(p))
  } catch {
    return false
  }
}

import { isBlockedRequest } from './blocklist'

/**
 * So'rov reklama/tracker ro'yxatiga tushsa true (mainFrame hech qachon bloklanmaydi).
 * initiatorUrl — so'rovni boshlagan sahifa (referrer/initiator): birinchi tomon so'rovlari bloklanmaydi.
 */
export function isBlocked(rawUrl: string, resourceType: string, initiatorUrl?: string): boolean {
  return isBlockedRequest(rawUrl, resourceType, initiatorUrl)
}

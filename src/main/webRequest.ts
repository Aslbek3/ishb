import type { Session } from 'electron'
import { isBlocked } from './adblock'
import type { NetSniffer } from './capture/netSniffer'

type Before = Parameters<Session['webRequest']['onBeforeRequest']>[0] extends infer L
  ? L extends (d: infer D, ...a: never[]) => unknown
    ? D
    : never
  : never

/** So'rovni boshlagan sahifa (birinchi/uchinchi tomon aniqlash uchun) */
function initiatorOf(d: Before): string | undefined {
  const r = (d as { referrer?: string }).referrer
  if (r) return r
  try {
    return d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : undefined
  } catch {
    return undefined
  }
}

/**
 * Electron har hodisaga bitta listener ruxsat beradi, shuning uchun reklama filtri
 * va tarmoq ushlagich shu yerda birlashtirilgan.
 */
export function installWebRequest(ses: Session, sniffer: NetSniffer, adblockOn: () => boolean = () => true): void {
  ses.webRequest.onBeforeRequest((d, cb) => {
    if (adblockOn() && isBlocked(d.url, d.resourceType, initiatorOf(d))) return cb({ cancel: true })
    sniffer.onBeforeRequest(d)
    cb({})
  })
  ses.webRequest.onSendHeaders((d) => sniffer.onSendHeaders(d))
  ses.webRequest.onHeadersReceived((d, cb) => {
    sniffer.onHeadersReceived(d)
    cb({})
  })
}

/** Maxfiy (xotiradagi) session: ushlagichsiz, faqat reklama bloklash. */
export function installAdblockOnly(ses: Session, adblockOn: () => boolean = () => true): void {
  ses.webRequest.onBeforeRequest((d, cb) => {
    cb(adblockOn() && isBlocked(d.url, d.resourceType, initiatorOf(d)) ? { cancel: true } : {})
  })
}

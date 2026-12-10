import type { Session } from 'electron'
import { isBlocked } from './adblock'
import type { NetSniffer } from './capture/netSniffer'

/**
 * Electron har hodisaga bitta listener ruxsat beradi, shuning uchun reklama filtri
 * va tarmoq ushlagich shu yerda birlashtirilgan.
 */
export function installWebRequest(ses: Session, sniffer: NetSniffer): void {
  ses.webRequest.onBeforeRequest((d, cb) => {
    if (isBlocked(d.url, d.resourceType)) return cb({ cancel: true })
    sniffer.onBeforeRequest(d)
    cb({})
  })
  ses.webRequest.onSendHeaders((d) => sniffer.onSendHeaders(d))
  ses.webRequest.onHeadersReceived((d, cb) => {
    sniffer.onHeadersReceived(d)
    cb({})
  })
}

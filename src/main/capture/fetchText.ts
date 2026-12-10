import { net, type Session } from 'electron'

const MAX_BYTES = 3 * 1024 * 1024

/**
 * Playlist/manifest matnini main process'da yuklaydi. Bu so'rovlar webContents'siz,
 * shuning uchun ushlagich ularni qayta ushlamaydi.
 */
export function fetchText(
  ses: Session,
  url: string,
  headers: Record<string, string>,
  timeoutMs = 15000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method: 'GET', session: ses, useSessionCookies: true })
    for (const name of ['user-agent', 'referer', 'origin', 'accept-language']) {
      const v = headers[name]
      if (!v) continue
      try {
        req.setHeader(name, v)
      } catch {
        /* ba'zi sarlavhalarni qo'yib bo'lmaydi */
      }
    }
    const timer = setTimeout(() => {
      req.abort()
      reject(new Error('timeout'))
    }, timeoutMs)
    req.on('response', (res) => {
      if (res.statusCode >= 400) {
        clearTimeout(timer)
        req.abort()
        return reject(new Error(`HTTP ${res.statusCode}`))
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c) => {
        size += c.length
        if (size > MAX_BYTES) {
          clearTimeout(timer)
          req.abort()
          return reject(new Error('too large'))
        }
        chunks.push(c)
      })
      res.on('end', () => {
        clearTimeout(timer)
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
      res.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
    })
    req.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    req.end()
  })
}

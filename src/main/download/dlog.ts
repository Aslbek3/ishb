import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Qiymati yashiriladigan so'rov parametrlari (nomi qoladi). */
const SECRET_PARAM = /^(token|sig|signature|e|h|key|hash|auth|hdnts|policy|key-pair-id|expires|exp|st)$/i

/** URL: host + yo'l qoladi, maxfiy parametrlar qiymati `***` bilan almashadi. */
export function maskUrl(raw: string): string {
  try {
    const u = new URL(raw)
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAM.test(k)) u.searchParams.set(k, '***')
    return u.toString().replace(/%2A%2A%2A/g, '***')
  } catch {
    return raw.replace(/([?&](?:token|sig|signature|e|h|key|hash|auth)=)[^&#\s]*/gi, '$1***')
  }
}

/** Sarlavhalar: faqat nomlar; cookie/authorization qiymati hech qachon yozilmaydi. */
export function describeHeaders(h: Record<string, string>): string {
  return Object.entries(h ?? {})
    .map(([k, v]) => (/^(cookie|authorization|proxy-authorization)$/i.test(k) ? `${k}: <maskalangan, ${String(v).length} belgi>` : `${k}: ${v}`))
    .join('\n    ')
}

/** ffmpeg argv: -i URL maskalanadi, -headers/-cookies qiymati yashiriladi. */
export function maskArgs(args: string[]): string {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-cookies' && i + 1 < args.length) {
      const n = args[++i].split('\n').filter(Boolean).length
      out.push(a, `<${n} cookie, maskalangan>`)
    } else if (a === '-headers' && i + 1 < args.length) {
      const names = args[++i].split(/\r\n/).map((l) => l.split(':')[0]).filter(Boolean)
      out.push(a, `<${names.join(',')}>`)
    } else if (a === '-i' && i + 1 < args.length) out.push(a, maskUrl(args[++i]))
    else out.push(a)
  }
  return out.map((s) => (/\s/.test(s) ? JSON.stringify(s) : s)).join(' ')
}

export type LogFn = (line: string) => void

export interface DownloadLog {
  path: string
  write: LogFn
}

/** `<dir>/download-<id>.log` (har urinishda qayta yoziladi). Yozish xatosi yuklashni to'xtatmaydi. */
export function createDownloadLog(dir: string, id: string): DownloadLog {
  const path = join(dir, `download-${id.replace(/[^\w-]/g, '_')}.log`)
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, '', 'utf8')
  } catch {
    /* log yozilmasa ham yuklash davom etadi */
  }
  return {
    path,
    write: (line) => {
      try {
        appendFileSync(path, `[${new Date().toISOString()}] ${line}\n`, 'utf8')
      } catch {
        /* ignore */
      }
    }
  }
}

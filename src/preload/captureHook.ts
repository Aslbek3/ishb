/* eslint-disable @typescript-eslint/no-explicit-any, prefer-rest-params, @typescript-eslint/no-this-alias */
/**
 * Sandboxed preload: sahifaning MAIN world'iga media-ushlash hook'ini o'rnatadi.
 * Faqat 'electron' va ../shared/capture import qilinadi.
 */
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { HOOK_CHANNEL, MEDIA_URL_RE } from '../shared/capture'
import type { HookRecord } from '../shared/capture'

/**
 * MAIN world'da bajariladi (Function.toString orqali string'ga aylantiriladi),
 * shu sabab tashqi o'zgaruvchilarga tayanmaydi.
 */
function mainWorldInstall(key: string, reSource: string, reFlags: string): void {
  try {
    const w: any = window
    const prop = '__oqim_' + key
    const report0: any = w[prop]
    try {
      delete w[prop]
    } catch {
      /* ignore */
    }
    if (typeof report0 !== 'function') return
    const guard = Symbol.for('oqim.hook.installed')
    if (w[guard]) return
    try {
      Object.defineProperty(w, guard, { value: true, enumerable: false })
    } catch {
      return
    }

    const MEDIA_RE = new RegExp(reSource, reFlags)
    const MANIFEST_RE = /\.(m3u8|mpd)(?=$|[?#])/i
    const FILE_RE = /\.(mp4|webm)(?=$|[?#])/i
    const CT_RE =
      /^(video\/|audio\/|application\/vnd\.apple\.mpegurl|application\/x-mpegurl|application\/dash\+xml)/i

    const noop = (): void => {}
    const FnToString = Function.prototype.toString
    const clip = (s: string): string => (s.length > 2000 ? s.slice(0, 2000) : s)

    const send = (rec: any): void => {
      try {
        report0(rec)
      } catch {
        /* ignore */
      }
    }

    const abs = (u: unknown): string | null => {
      try {
        if (u === null || u === undefined) return null
        const s = typeof u === 'string' ? u : String((u as any).href ?? u)
        return clip(new URL(s, document.baseURI).href)
      } catch {
        return null
      }
    }
    const isHttp = (u: string): boolean => /^https?:/i.test(u)

    const mask = (patched: any, orig: any): void => {
      try {
        Object.defineProperty(patched, 'name', { value: orig.name, configurable: true })
        Object.defineProperty(patched, 'length', { value: orig.length, configurable: true })
        Object.defineProperty(patched, 'toString', {
          value: function toString() {
            return FnToString.call(orig)
          },
          configurable: true,
          writable: true,
          enumerable: false
        })
      } catch {
        /* ignore */
      }
    }

    // --- recent media urls
    const recent: string[] = []
    const noteMedia = (u: string): void => {
      if (!isHttp(u)) return
      const i = recent.indexOf(u)
      if (i >= 0) recent.splice(i, 1)
      recent.push(u)
      if (recent.length > 10) recent.shift()
    }
    const fromRecent = (): string[] => {
      for (let i = recent.length - 1; i >= 0; i--) if (MANIFEST_RE.test(recent[i])) return [recent[i]]
      for (let i = recent.length - 1; i >= 0; i--) if (FILE_RE.test(recent[i])) return [recent[i]]
      return []
    }
    const cleanSources = (arr: string[]): string[] =>
      arr
        .filter((s) => typeof s === 'string' && isHttp(s))
        .slice(0, 5)
        .map(clip)

    const blobSrc = new WeakMap<object, string>()
    const blobUrlSources = new Map<string, string[]>()

    const toHeaders = (h: any): Record<string, string> => {
      const out: Record<string, string> = {}
      try {
        if (!h) return out
        if (typeof Headers !== 'undefined' && h instanceof Headers) {
          h.forEach((v: string, k: string) => {
            out[k] = clip(String(v))
          })
        } else if (Array.isArray(h)) {
          for (const p of h) if (p && p.length >= 2) out[String(p[0])] = clip(String(p[1]))
        } else if (typeof h === 'object') {
          for (const k of Object.keys(h)) out[k] = clip(String(h[k]))
        }
      } catch {
        /* ignore */
      }
      return out
    }

    const reportRequest = (via: 'xhr' | 'fetch', url: string, method: string, headers: Record<string, string>): void => {
      noteMedia(url)
      send({ type: 'request', via, url, method, headers })
    }

    // --- XHR
    try {
      const XP: any = XMLHttpRequest.prototype
      const info = new WeakMap<object, { method: string; url: string; headers: Record<string, string>; sent: boolean }>()
      const origOpen = XP.open
      const origSet = XP.setRequestHeader
      const origSend = XP.send

      const open = function (this: any, method: any, url: any): any {
        try {
          const u = abs(url)
          if (u) info.set(this, { method: String(method || 'GET').toUpperCase(), url: u, headers: {}, sent: false })
        } catch {
          /* ignore */
        }
        return origOpen.apply(this, arguments)
      }
      mask(open, origOpen)
      XP.open = open

      const setRequestHeader = function (this: any, name: any, value: any): any {
        try {
          const i = info.get(this)
          if (i) i.headers[String(name)] = clip(String(value))
        } catch {
          /* ignore */
        }
        return origSet.apply(this, arguments)
      }
      mask(setRequestHeader, origSet)
      XP.setRequestHeader = setRequestHeader

      const sendFn = function (this: any): any {
        try {
          const i = info.get(this)
          if (i && !i.sent) {
            i.sent = true
            const xhr: XMLHttpRequest = this
            let reported = false
            if (MEDIA_RE.test(i.url)) {
              reported = true
              reportRequest('xhr', i.url, i.method, i.headers)
            }
            xhr.addEventListener('readystatechange', () => {
              try {
                if (reported || xhr.readyState < 2) return
                const ct = xhr.getResponseHeader('content-type')
                if (ct && CT_RE.test(ct)) {
                  reported = true
                  reportRequest('xhr', i.url, i.method, i.headers)
                }
              } catch {
                /* ignore */
              }
            })
            xhr.addEventListener('load', () => {
              try {
                if (xhr.responseType === 'blob' && xhr.response instanceof Blob) blobSrc.set(xhr.response, i.url)
              } catch {
                /* ignore */
              }
            })
          }
        } catch {
          /* ignore */
        }
        return origSend.apply(this, arguments)
      }
      mask(sendFn, origSend)
      XP.send = sendFn
    } catch {
      /* ignore */
    }

    // --- fetch
    try {
      const origFetch = w.fetch
      if (typeof origFetch === 'function') {
        const fetchFn = function (this: any, input: any, init?: any): any {
          let url: string | null = null
          let method = 'GET'
          let headers: Record<string, string> = {}
          let reported = false
          try {
            const isReq = typeof Request !== 'undefined' && input instanceof Request
            url = abs(isReq ? input.url : input)
            method = String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase()
            headers = Object.assign({}, isReq ? toHeaders(input.headers) : {}, toHeaders(init && init.headers))
            if (url && MEDIA_RE.test(url)) {
              reported = true
              reportRequest('fetch', url, method, headers)
            }
          } catch {
            /* ignore */
          }
          const p = origFetch.apply(this, arguments)
          try {
            if (url && !reported) {
              const u = url
              Promise.resolve(p)
                .then((res: any) => {
                  try {
                    const ct = res && res.headers && res.headers.get('content-type')
                    if (ct && CT_RE.test(ct)) reportRequest('fetch', abs(res.url) || u, method, headers)
                  } catch {
                    /* ignore */
                  }
                })
                .catch(noop)
            }
          } catch {
            /* ignore */
          }
          return p
        }
        mask(fetchFn, origFetch)
        w.fetch = fetchFn
      }
      const RP: any = typeof Response !== 'undefined' ? Response.prototype : null
      if (RP && typeof RP.blob === 'function') {
        const origBlob = RP.blob
        const blobFn = function (this: any): any {
          const p = origBlob.apply(this, arguments)
          try {
            const u = this.url
            if (u && isHttp(u)) {
              Promise.resolve(p)
                .then((b: any) => {
                  try {
                    if (b instanceof Blob) blobSrc.set(b, u)
                  } catch {
                    /* ignore */
                  }
                })
                .catch(noop)
            }
          } catch {
            /* ignore */
          }
          return p
        }
        mask(blobFn, origBlob)
        RP.blob = blobFn
      }
    } catch {
      /* ignore */
    }

    // --- media element src / blob
    const reportBlob = (blobUrl: string, sources: string[]): void => {
      send({ type: 'blob', blobUrl: clip(blobUrl), sources })
    }
    const handleMediaSrc = (raw: unknown): void => {
      try {
        const u = abs(raw)
        if (!u) return
        if (u.startsWith('blob:')) {
          const sources = cleanSources(blobUrlSources.get(u) || fromRecent())
          send({ type: 'media-src', url: u, sources })
          reportBlob(u, sources)
        } else {
          send({ type: 'media-src', url: u, sources: cleanSources(fromRecent()) })
        }
      } catch {
        /* ignore */
      }
    }

    try {
      const MP: any = HTMLMediaElement.prototype
      const d = Object.getOwnPropertyDescriptor(MP, 'src')
      if (d && d.set) {
        const origSetter = d.set
        const setter = function (this: any, v: any): void {
          handleMediaSrc(v)
          return origSetter.call(this, v)
        }
        mask(setter, origSetter)
        Object.defineProperty(MP, 'src', { get: d.get, set: setter, enumerable: d.enumerable, configurable: true })
      }
    } catch {
      /* ignore */
    }
    try {
      const SP: any = HTMLSourceElement.prototype
      const d = Object.getOwnPropertyDescriptor(SP, 'src')
      if (d && d.set) {
        const origSetter = d.set
        const setter = function (this: any, v: any): void {
          handleMediaSrc(v)
          return origSetter.call(this, v)
        }
        mask(setter, origSetter)
        Object.defineProperty(SP, 'src', { get: d.get, set: setter, enumerable: d.enumerable, configurable: true })
      }
    } catch {
      /* ignore */
    }
    try {
      const EP: any = Element.prototype
      const origSetAttr = EP.setAttribute
      const setAttr = function (this: any, name: any, value: any): any {
        try {
          if (
            String(name).toLowerCase() === 'src' &&
            (this instanceof HTMLMediaElement || this instanceof HTMLSourceElement)
          )
            handleMediaSrc(value)
        } catch {
          /* ignore */
        }
        return origSetAttr.apply(this, arguments)
      }
      mask(setAttr, origSetAttr)
      EP.setAttribute = setAttr
    } catch {
      /* ignore */
    }

    // --- createObjectURL
    try {
      const origCreate = URL.createObjectURL
      const create = function (this: any, obj: any): any {
        const u = origCreate.apply(this, arguments as any)
        try {
          let s: string[]
          if (obj instanceof Blob && blobSrc.has(obj)) s = [blobSrc.get(obj) as string]
          else s = fromRecent()
          s = cleanSources(s)
          blobUrlSources.set(u, s)
          if (blobUrlSources.size > 200) {
            const first = blobUrlSources.keys().next().value
            if (first !== undefined) blobUrlSources.delete(first)
          }
          reportBlob(u, s)
        } catch {
          /* ignore */
        }
        return u
      }
      mask(create, origCreate)
      URL.createObjectURL = create
    } catch {
      /* ignore */
    }

    // --- MSE
    try {
      if (typeof MediaSource !== 'undefined') {
        const MS: any = MediaSource.prototype
        const origAdd = MS.addSourceBuffer
        const add = function (this: any, mime: any): any {
          try {
            send({ type: 'mse', mime: clip(String(mime)) })
          } catch {
            /* ignore */
          }
          return origAdd.apply(this, arguments)
        }
        mask(add, origAdd)
        MS.addSourceBuffer = add
      }
    } catch {
      /* ignore */
    }
  } catch {
    /* never break the page */
  }
}

function install(): void {
  try {
    const bytes = new Uint8Array(12)
    crypto.getRandomValues(bytes)
    const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    contextBridge.exposeInMainWorld('__oqim_' + key, (record: unknown): void => {
      try {
        ipcRenderer.send(HOOK_CHANNEL, record as HookRecord)
      } catch {
        /* ignore */
      }
    })
    const code = `(${mainWorldInstall.toString()})(${JSON.stringify(key)},${JSON.stringify(
      MEDIA_URL_RE.source
    )},${JSON.stringify(MEDIA_URL_RE.flags)})`
    webFrame.executeJavaScript(code).catch(() => {})
  } catch {
    /* never break the page */
  }
}

/** DOM skaneri: <video src>, <video><source>, <audio> — o'ynatilmagan (preload=none) videolar uchun ham. */
function startDomScanner(): void {
  try {
    const seen = new Set<string>()
    const collect = (): string[] => {
      const found: string[] = []
      const add = (v: string | null | undefined): void => {
        if (!v) return
        try {
          const u = new URL(v, document.baseURI)
          if ((u.protocol === 'http:' || u.protocol === 'https:') && !seen.has(u.href)) {
            seen.add(u.href)
            found.push(u.href.slice(0, 2000))
          }
        } catch {
          /* yaroqsiz URL */
        }
      }
      document.querySelectorAll('video, audio').forEach((el) => {
        const m = el as HTMLMediaElement
        add(m.currentSrc)
        add(m.getAttribute('src'))
        el.querySelectorAll('source').forEach((s) => add(s.getAttribute('src')))
      })
      return found.slice(0, 50)
    }
    const scan = (): void => {
      try {
        const urls = collect()
        if (urls.length) ipcRenderer.send(HOOK_CHANNEL, { type: 'dom-scan', pageUrl: location.href, urls } satisfies HookRecord)
      } catch {
        /* ignore */
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(scan, 300)
    }
    const start = (): void => {
      scan()
      setTimeout(scan, 2000)
      new MutationObserver(later).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src']
      })
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
  } catch {
    /* never break the page */
  }
}

install()
startDomScanner()

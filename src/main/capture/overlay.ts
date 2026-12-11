import type { WebContents } from 'electron'
import type { CaptureEntry, OverlayEntry } from '../../shared/capture'
import { t, type I18nKey, type Lang } from '../../shared/i18n'

import { randomBytes } from 'node:crypto'

/** Overlay tugmasi bosilganda sahifa console'ga shu prefiks bilan yozadi (main tinglaydi). Har ishga tushishda tasodifiy. */
export const OPEN_SIGNAL = `oqim-open:${randomBytes(6).toString('hex')}:`

const LABEL_KEYS = [
  'capture.button',
  'capture.protected',
  'capture.title',
  'capture.close',
  'capture.video',
  'capture.audio',
  'capture.original',
  'capture.unknownQuality',
  'capture.drmNote',
  'capture.noVariants',
  'capture.segments',
  'capture.innerPlayer',
  'ytdlp.try',
  'unit.mb',
  'unit.mbps',
  'unit.kbps'
] as const satisfies readonly I18nKey[]

/** Sahifaga cookie/sarlavhalarsiz, faqat ko'rsatish uchun kerakli ma'lumot beriladi. */
export function toOverlayEntries(entries: CaptureEntry[]): OverlayEntry[] {
  return entries.map((e) => ({
    id: e.id,
    url: e.url,
    kind: e.kind,
    contentLength: e.contentLength,
    drm: e.drm,
    segments: e.segmentCount,
    variants: e.variants.map((v) => ({
      kind: v.kind,
      height: v.height,
      bandwidth: v.bandwidth,
      codecs: v.codecs,
      lang: v.lang ?? null
    }))
  })) as OverlayEntry[]
}

// Shadow DOM (closed) ichidagi suzuvchi tugma. Barcha matn textContent orqali qo'yiladi.
const SCRIPT = `(function(P){try{
var K=Symbol.for('oqim.overlay'),o=document[K];
if(!o&&P.onlyIfExists)return;
if(!o){
 var host=document.createElement('div');host.setAttribute('style','all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;');
 var root=host.attachShadow({mode:'closed'});
 var st=document.createElement('style');
 st.textContent='*{box-sizing:border-box;font-family:system-ui,sans-serif}.wrap{display:flex;flex-direction:column;align-items:flex-end;gap:8px}'
 +'.fab{all:unset;cursor:pointer;background:#2563eb;color:#fff;font-size:14px;font-weight:600;padding:10px 16px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.35)}'
 +'.fab:hover{background:#1d4ed8}.fab.drm{background:#dc2626}.fab.hint{background:#475569;cursor:default;font-weight:500;font-size:12px}.fab.compact{padding:6px 9px;font-size:13px}'
 +'.panel{width:340px;max-width:calc(100vw - 32px);max-height:70vh;overflow:auto;background:#fff;color:#111;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.4);padding:12px;font-size:13px}'
 +'.hd{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:8px}'
 +'.x{all:unset;cursor:pointer;padding:2px 8px;font-size:16px}.item{border-top:1px solid #e5e7eb;padding:8px 0}'
 +'.name{font-weight:600;word-break:break-all}.meta{color:#6b7280;font-size:12px;margin:2px 0 4px}'
 +'.row{padding:4px 8px;background:#f3f4f6;border-radius:6px;margin:3px 0;display:flex;justify-content:space-between;gap:8px}'
 +'.tag{display:inline-block;background:#dc2626;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;margin-left:6px}.sec{color:#6b7280;font-size:11px;margin-top:6px;text-transform:uppercase}'
 +'.row2{display:flex;gap:6px;align-items:center}.fab.sug{background:#475569;font-size:12px;font-weight:500;padding:8px 13px}.fab.sug:hover{background:#334155}'
 +'.xs{all:unset;cursor:pointer;color:#fff;background:#475569;border-radius:999px;width:24px;height:24px;text-align:center;line-height:24px;font-size:13px}.xs:hover{background:#334155}';
 root.appendChild(st);
 var wrap=document.createElement('div');wrap.className='wrap';root.appendChild(wrap);
 o={host:host,wrap:wrap,P:null,
  update:function(p){
   o.P=p;var L=p.labels;
   if(!p.entries.length&&!p.inner&&(!p.suggest||o.dismissed)){host.style.display='none';return}
   host.style.display='';
   if(!host.isConnected)(document.documentElement||document).appendChild(host);
   if(!p.entries.length&&!p.inner){wrap.textContent='';var row=document.createElement('div');row.className='row2';
    var sb=document.createElement('button');sb.className='fab sug';sb.textContent=L['ytdlp.try'];
    sb.addEventListener('click',function(ev){ev.stopPropagation();try{console.debug(p.signal+'{"ytdlp":1}')}catch(_){}});
    var xb=document.createElement('button');xb.className='xs';xb.textContent='\u00d7';
    xb.addEventListener('click',function(ev){ev.stopPropagation();o.dismissed=true;host.style.display='none'});
    row.appendChild(sb);row.appendChild(xb);wrap.appendChild(row);return}
   if(!p.entries.length){wrap.textContent='';var hb=document.createElement('div');hb.className='fab hint';hb.textContent=L['capture.innerPlayer'];wrap.appendChild(hb);return}
   var compact=window.innerWidth<300||window.innerHeight<200;
   var all=p.entries.every(function(e){return e.drm});
   wrap.textContent='';
   var b=document.createElement('button');b.className='fab'+(all?' drm':'');
   var full=all?L['capture.protected']:(L['capture.button']+' ('+p.entries.length+')');
   if(compact){b.className+=' compact';b.title=full;b.textContent=all?'\\u26a0':'\\u2b07'+(p.entries.length>1?p.entries.length:'')}else b.textContent=full;
   // bosilganda sifat oynasi (asosiy renderer) ochiladi: main console-xabar orqali biladi
   b.addEventListener('click',function(ev){ev.stopPropagation();try{console.debug(p.signal+JSON.stringify(p.entries.map(function(e){return e.id})))}catch(_){}});
   wrap.appendChild(b);
  }
 };
 document[K]=o;(document.documentElement||document).appendChild(host);
 window.addEventListener('resize',function(){if(o.P)o.update(o.P)});
}
o.update(P);
}catch(e){}})(`

export class Overlay {
  private timers = new Map<number, NodeJS.Timeout>()

  constructor(private readonly getLang: () => Lang) {}

  /** Tab uchun overlay'ni yangilaydi (50ms ichida jamlab). */
  schedule(tabId: number, wc: WebContents, entries: () => CaptureEntry[], suggest: () => boolean = () => false): void {
    if (this.timers.has(tabId)) return
    this.timers.set(
      tabId,
      setTimeout(() => {
        this.timers.delete(tabId)
        this.render(wc, entries(), suggest())
      }, 50)
    )
  }

  /** Har frame o'z yozuvlarini ko'rsatadi; asosiy sahifada yozuv bo'lmasa-yu, ichki frame'da bo'lsa — belgi chiqadi. */
  render(wc: WebContents, entries: CaptureEntry[], suggest = false): void {
    if (wc.isDestroyed()) return
    const lang = this.getLang()
    const labels: Record<string, string> = {}
    for (const k of LABEL_KEYS) labels[k] = t(lang, k)
    const mainKey = wc.mainFrame.frameTreeNodeId
    const keyOf = (e: CaptureEntry): number => e.frameKey ?? mainKey
    const subHas = entries.some((e) => keyOf(e) !== mainKey)
    for (const frame of wc.mainFrame.framesInSubtree.slice(0, 20)) {
      if (!/^https?:/i.test(frame.url)) continue
      const own = entries.filter((e) => keyOf(e) === frame.frameTreeNodeId)
      const inner = frame === wc.mainFrame && own.length === 0 && subHas
      // yt-dlp taklifi: faqat asosiy frame'da, hech narsa ushlanmaganda
      const sug = suggest && frame === wc.mainFrame && own.length === 0 && !inner
      const payload = JSON.stringify({
        labels,
        signal: OPEN_SIGNAL,
        entries: toOverlayEntries(own),
        inner,
        suggest: sug,
        onlyIfExists: own.length === 0 && !inner && !sug
      })
      // JSON ichidagi U+2028/2029 va '<' skriptni buzmasligi uchun
      const safe = payload.replace(new RegExp('[\\u2028\\u2029<]', 'g'), (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
      void frame.executeJavaScript(`${SCRIPT}${safe})`).catch(() => undefined)
    }
  }

  dispose(tabId: number): void {
    const timer = this.timers.get(tabId)
    if (timer) clearTimeout(timer)
    this.timers.delete(tabId)
  }
}

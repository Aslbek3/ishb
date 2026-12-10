import type { WebContents } from 'electron'
import type { CaptureEntry, OverlayEntry } from '../../shared/capture'
import { t, type I18nKey, type Lang } from '../../shared/i18n'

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
 +'.fab:hover{background:#1d4ed8}.fab.drm{background:#dc2626;cursor:default}.fab.hint{background:#475569;cursor:default;font-weight:500;font-size:12px}.fab.compact{padding:6px 9px;font-size:13px}'
 +'.panel{width:340px;max-width:calc(100vw - 32px);max-height:70vh;overflow:auto;background:#fff;color:#111;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.4);padding:12px;font-size:13px}'
 +'.hd{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:8px}'
 +'.x{all:unset;cursor:pointer;padding:2px 8px;font-size:16px}.item{border-top:1px solid #e5e7eb;padding:8px 0}'
 +'.name{font-weight:600;word-break:break-all}.meta{color:#6b7280;font-size:12px;margin:2px 0 4px}'
 +'.row{padding:4px 8px;background:#f3f4f6;border-radius:6px;margin:3px 0;display:flex;justify-content:space-between;gap:8px}'
 +'.tag{display:inline-block;background:#dc2626;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;margin-left:6px}.sec{color:#6b7280;font-size:11px;margin-top:6px;text-transform:uppercase}';
 root.appendChild(st);
 var wrap=document.createElement('div');wrap.className='wrap';root.appendChild(wrap);
 o={host:host,wrap:wrap,open:false,P:null,
  update:function(p){
   o.P=p;var L=p.labels;
   if(!p.entries.length&&!p.inner){host.style.display='none';return}
   host.style.display='';
   if(!host.isConnected)(document.documentElement||document).appendChild(host);
   if(!p.entries.length){wrap.textContent='';var hb=document.createElement('div');hb.className='fab hint';hb.textContent=L['capture.innerPlayer'];wrap.appendChild(hb);return}
   var compact=window.innerWidth<300||window.innerHeight<200;
   var all=p.entries.every(function(e){return e.drm});
   if(all)o.open=false;
   wrap.textContent='';
   if(o.open){wrap.appendChild(o.panel(p))}
   var b=document.createElement('button');b.className='fab'+(all?' drm':'');
   var full=all?L['capture.protected']:(L['capture.button']+' ('+p.entries.length+')');
   if(compact){b.className+=' compact';b.title=full;b.textContent=all?'\\u26a0':'\\u2b07'+(p.entries.length>1?p.entries.length:'')}else b.textContent=full;
   if(!all)b.addEventListener('click',function(ev){ev.stopPropagation();o.open=!o.open;o.update(o.P)});
   wrap.appendChild(b);
  },
  panel:function(p){
   var L=p.labels,d=document.createElement('div');d.className='panel';
   var hd=document.createElement('div');hd.className='hd';
   var h=document.createElement('span');h.textContent=L['capture.title'];hd.appendChild(h);
   var x=document.createElement('button');x.className='x';x.textContent='\\u00d7';x.title=L['capture.close'];
   x.addEventListener('click',function(){o.open=false;o.update(o.P)});hd.appendChild(x);d.appendChild(hd);
   function mb(n){return (n/1048576).toFixed(1)+' '+L['unit.mb']}
   function rate(n){return n>=1e6?(n/1e6).toFixed(1)+' '+L['unit.mbps']:Math.round(n/1e3)+' '+L['unit.kbps']}
   function row(txt,r){var e=document.createElement('div');e.className='row';var a=document.createElement('span');a.textContent=txt;e.appendChild(a);if(r){var c=document.createElement('span');c.textContent=r;e.appendChild(c)}return e}
   p.entries.forEach(function(e){
    var it=document.createElement('div');it.className='item';
    var nm=document.createElement('div');nm.className='name';
    var label;try{var u=new URL(e.url);label=(u.pathname.split('/').pop()||u.host)+' \\u00b7 '+u.host}catch(_){label=e.url}
    nm.textContent=e.kind.toUpperCase()+' \\u00b7 '+label;
    if(e.drm){var tg=document.createElement('span');tg.className='tag';tg.textContent=L['capture.protected'];nm.appendChild(tg)}
    it.appendChild(nm);
    var meta=[];if(e.contentLength)meta.push(mb(e.contentLength));if(e.segments)meta.push(e.segments+' '+L['capture.segments']);
    if(meta.length){var m=document.createElement('div');m.className='meta';m.textContent=meta.join(' \\u00b7 ');it.appendChild(m)}
    if(e.drm){var n=document.createElement('div');n.className='meta';n.textContent=L['capture.drmNote'];it.appendChild(n)}
    else{
     var vs=e.variants.filter(function(v){return v.kind==='video'}),as=e.variants.filter(function(v){return v.kind==='audio'});
     if(!vs.length&&!as.length)it.appendChild(row(L['capture.noVariants']));
     vs.forEach(function(v){
      var q=v.height?v.height+'p':(e.kind==='file'?L['capture.original']:L['capture.unknownQuality']);
      it.appendChild(row(q,[v.bandwidth?rate(v.bandwidth):'',v.codecs||''].filter(Boolean).join(' \\u00b7 ')))});
     if(as.length){var s=document.createElement('div');s.className='sec';s.textContent=L['capture.audio'];it.appendChild(s);
      as.forEach(function(v){it.appendChild(row((v.lang||L['capture.audio']),[v.bandwidth?rate(v.bandwidth):'',v.codecs||''].filter(Boolean).join(' \\u00b7 ')))})}
    }
    d.appendChild(it)});
   return d}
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
  schedule(tabId: number, wc: WebContents, entries: () => CaptureEntry[]): void {
    if (this.timers.has(tabId)) return
    this.timers.set(
      tabId,
      setTimeout(() => {
        this.timers.delete(tabId)
        this.render(wc, entries())
      }, 50)
    )
  }

  /** Har frame o'z yozuvlarini ko'rsatadi; asosiy sahifada yozuv bo'lmasa-yu, ichki frame'da bo'lsa — belgi chiqadi. */
  render(wc: WebContents, entries: CaptureEntry[]): void {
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
      const payload = JSON.stringify({
        labels,
        entries: toOverlayEntries(own),
        inner,
        onlyIfExists: own.length === 0 && !inner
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

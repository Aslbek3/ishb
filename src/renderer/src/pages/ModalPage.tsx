import { useEffect, useState } from 'react'
import type { ModalMessage } from '@shared/types'
import type { QualityEntry, QualityOffer } from '@shared/capture'
import type { I18nKey, Lang } from '@shared/i18n'
import { YT_BEST, type YtFormat, type YtdlpModalState } from '@shared/ytdlp'
import { fmtBytes, useTr } from '../lib'

function codecShort(c: string | null): string {
  if (!c) return ''
  const v = c.split(',')[0].trim()
  if (/^avc|h264/i.test(v)) return 'H.264'
  if (/^hvc|^hev|h265/i.test(v)) return 'HEVC'
  if (/^av01/i.test(v)) return 'AV1'
  if (/^vp0?9/i.test(v)) return 'VP9'
  if (/^mp4a|aac/i.test(v)) return 'AAC'
  return v
}

function Quality({ offer, lang }: { offer: QualityOffer; lang: Lang }): React.JSX.Element {
  const { tr } = useTr()
  const [entries, setEntries] = useState<QualityEntry[]>(offer.entries)
  const [entryId, setEntryId] = useState(offer.entries[0]?.id ?? '')
  const entry: QualityEntry | undefined = entries.find((e) => e.id === entryId) ?? entries[0]
  const [now, setNow] = useState(() => Date.now())
  const [refreshing, setRefreshing] = useState(false)
  const [refreshErr, setRefreshErr] = useState('')
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(t)
  }, [])
  const [opt, setOpt] = useState(0)
  const [aud, setAud] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setOpt(0)
    setAud(0)
  }, [entryId])
  if (!entry) return <></>
  const picked = entry.options.find((o) => o.idx === opt)?.existing ?? null
  const start = (force: boolean, allowDuplicate = false): void => {
    setBusy(true)
    void window.oqim
      .qualityStart({ tabId: offer.tabId, entryId: entry.id, optionIdx: opt, audioIdx: entry.audios.length ? aud : null, force, allowDuplicate })
      .then((task) => {
        if (!task) window.oqim.modalClose()
      })
  }
  const remainingSec = entry.expiresAt != null ? Math.floor((entry.expiresAt - now) / 1000) : null
  const expiring = remainingSec != null && remainingSec < 120
  const refresh = (): void => {
    setRefreshing(true)
    setRefreshErr('')
    void window.oqim
      .refreshQuality({ tabId: offer.tabId, entryId: entry.id })
      .then((r) => {
        if (r.ok) setEntries((list) => list.map((e) => (e.id === r.entry.id ? r.entry : e)))
        else setRefreshErr(r.error)
      })
      .catch((e: unknown) => setRefreshErr(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setRefreshing(false)
        setNow(Date.now())
      })
  }
  const single = entry.kind === 'hls' && entry.options.length === 1
  const label = (o: QualityEntry['options'][number]): string =>
    single
      ? o.height
        ? `${tr('capture.origQuality')} (${o.height}p)`
        : tr('capture.origQuality')
      : o.height
        ? `${o.height}p`
        : entry.kind === 'file'
          ? tr('quality.original')
          : tr('quality.unknown')
  return (
    <div className="dialog" role="dialog" aria-label={tr('quality.title')} data-testid="quality-dialog">
      <h2>{tr('quality.title')}</h2>
      <div className="dlg-sub" title={offer.pageUrl}>
        {offer.title}
      </div>
      {entries.length > 1 && (
        <select className="select full" value={entry.id} onChange={(e) => setEntryId(e.target.value)} aria-label={tr('quality.entry')}>
          {entries.map((e, i) => (
            <option key={e.id} value={e.id}>
              {tr('quality.entry')} {i + 1}: {e.kind.toUpperCase()} · {e.host}
            </option>
          ))}
        </select>
      )}
      {expiring && (
        <div className="dl-banner warn" data-testid="expiry-warn">
          {remainingSec <= 0 ? tr('quality.expired') : tr('quality.expiring')}{' '}
          <button className="dl-btn" disabled={refreshing} onClick={refresh} data-testid="quality-refresh">
            {refreshing ? tr('quality.refreshing') : tr('quality.refresh')}
          </button>
          {refreshErr && (
            <div data-testid="refresh-error">
              {tr('quality.refreshFail')}: {refreshErr}
            </div>
          )}
        </div>
      )}
      {entry.drm ? (
        <div className="dl-banner warn" data-testid="drm-note">
          {tr('quality.drm')}
        </div>
      ) : entry.options.length === 0 ? (
        <p className="empty">{tr('quality.noOptions')}</p>
      ) : (
        <div className="options" role="radiogroup">
          {entry.options.map((o) => (
            <label key={o.idx} className={'opt' + (opt === o.idx ? ' on' : '')} data-testid="quality-option">
              <input type="radio" name="q" checked={opt === o.idx} onChange={() => setOpt(o.idx)} />
              <span className="opt-h">{label(o)}</span>
              <span className="opt-c">{codecShort(o.codecs)}</span>
              {o.existing && (
                <span className={'badge ' + (o.existing.status === 'done' ? 'ok' : 'info')} data-testid="quality-have">
                  {o.existing.status === 'done' ? tr('quality.have') : tr('quality.haveLive')}
                </span>
              )}
              <span className="opt-s">{o.estBytes ? `${tr('quality.approx')} ${fmtBytes(lang, o.estBytes)}` : ''}</span>
            </label>
          ))}
        </div>
      )}
      {!entry.drm && entry.audios.length > 0 && (
        <div className="audio-line" data-testid="audio-line">
          {entry.audios.length === 1 ? (
            <>
              {tr('quality.audioLine')}: {entry.audios[0].lang || codecShort(entry.audios[0].codecs) || '—'}
              {entry.audios[0].lang && entry.audios[0].codecs ? ` · ${codecShort(entry.audios[0].codecs)}` : ''}
            </>
          ) : (
            <label>
              {tr('quality.audioLine')}:{' '}
              <select className="select" value={aud} onChange={(e) => setAud(Number(e.target.value))}>
                {entry.audios.map((a) => (
                  <option key={a.idx} value={a.idx}>
                    {[a.lang, codecShort(a.codecs)].filter(Boolean).join(' · ') || `#${a.idx + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {!entry.drm && picked && (
        <div className="dl-banner info" data-testid="quality-dup-note">
          {picked.status === 'done' ? tr('quality.haveText') : tr('quality.haveLiveText')}
        </div>
      )}
      <div className="dlg-actions">
        <button className="dl-btn" onClick={() => window.oqim.modalClose()}>
          {tr('quality.cancel')}
        </button>
        {!entry.drm && picked && (
          <button className="dl-btn" disabled={busy} onClick={() => start(false, true)} data-testid="quality-again">
            {tr('quality.again')}
          </button>
        )}
        {entry.drm ? (
          <button className="dl-btn danger" disabled={busy} onClick={() => start(true)} data-testid="drm-try">
            {tr('quality.drmTry')}
          </button>
        ) : (
          <button className="dl-btn primary" disabled={busy || entry.options.length === 0} onClick={() => start(false)} data-testid="quality-go">
            {picked ? (picked.status === 'done' ? tr('quality.watch') : tr('quality.toDownloads')) : tr('quality.go')}
          </button>
        )}
      </div>
    </div>
  )
}

function ytLabel(f: YtFormat): string {
  if (f.audioOnly) return 'audio'
  return f.height ? `${f.height}p${f.fps && f.fps > 30 ? f.fps : ''}` : (f.resolution ?? '?')
}

function Ytdlp({ state, lang }: { state: YtdlpModalState; lang: Lang }): React.JSX.Element {
  const { tr } = useTr()
  const [sel, setSel] = useState<string>(YT_BEST)
  const [pl, setPl] = useState(false)
  const [busy, setBusy] = useState(false)
  const head = (
    <>
      <h2>{tr('ytdlp.title')}</h2>
      <div className="dlg-sub" title={state.pageUrl}>
        {state.title}
      </div>
    </>
  )
  if (state.phase === 'loading') {
    return (
      <div className="dialog" role="dialog" aria-label={tr('ytdlp.title')} data-testid="ytdlp-dialog" data-phase="loading">
        {head}
        <p className="empty">{tr('ytdlp.loading')}</p>
        <div className="dlg-actions">
          <button className="dl-btn" onClick={() => window.oqim.modalClose()}>
            {tr('quality.cancel')}
          </button>
        </div>
      </div>
    )
  }
  if (state.phase === 'error') {
    const login = state.code === 'LOGIN_REQUIRED'
    return (
      <div className="dialog" role="dialog" aria-label={tr('ytdlp.title')} data-testid="ytdlp-dialog" data-phase="error" data-code={state.code}>
        {head}
        <div className="dl-banner warn" data-testid="ytdlp-error">
          {tr(('error.' + state.code) as I18nKey)}
        </div>
        {(state.code === 'YTDLP_FAIL' || state.code === 'TOOL_FAIL') && state.detail && <pre className="dlg-err">{state.detail}</pre>}
        <div className="dlg-actions">
          <button className="dl-btn" onClick={() => window.oqim.modalClose()}>
            {tr('ytdlp.close')}
          </button>
          {login ? (
            <button className="dl-btn primary" onClick={() => window.oqim.ytdlpOpenSite()} data-testid="ytdlp-open-site">
              {tr('ytdlp.openSite')}
            </button>
          ) : state.code === 'NO_VIDEO' ? (
            <button className="dl-btn" onClick={() => window.oqim.ytdlpOpen(true)} data-testid="ytdlp-force">
              {tr('ytdlp.force')}
            </button>
          ) : (
            <button className="dl-btn" onClick={() => window.oqim.ytdlpOpen()} data-testid="ytdlp-retry">
              {tr('ytdlp.retry')}
            </button>
          )}
        </div>
      </div>
    )
  }
  const { listing, canMerge } = state
  // sifat bo'yicha: video (katta → kichik), keyin audio
  const formats = [...listing.formats].sort((a, b) => Number(a.audioOnly) - Number(b.audioOnly) || (b.height ?? 0) - (a.height ?? 0) || (b.bytes ?? 0) - (a.bytes ?? 0))
  const start = (): void => {
    setBusy(true)
    void window.oqim.ytdlpStart({ tabId: state.tabId, formatId: sel, playlist: pl }).then((task) => {
      if (!task) window.oqim.modalClose()
    })
  }
  return (
    <div className="dialog" role="dialog" aria-label={tr('ytdlp.title')} data-testid="ytdlp-dialog" data-phase="ready">
      {head}
      {!canMerge && <div className="dl-banner warn">{tr('ytdlp.mergeOff')}</div>}
      <div className="options" role="radiogroup">
        <label className={'opt' + (sel === YT_BEST ? ' on' : '')} data-testid="ytdlp-best">
          <input type="radio" name="yt" checked={sel === YT_BEST} onChange={() => setSel(YT_BEST)} />
          <span className="opt-h">{tr('ytdlp.bestMp4')}</span>
          <span className="opt-s">{tr('ytdlp.bestMp4Hint')}</span>
        </label>
        {formats.map((f) => {
          const off = f.videoOnly && !canMerge
          return (
            <label key={f.id} className={'opt' + (sel === f.id ? ' on' : '') + (off ? ' off' : '')} data-testid="ytdlp-format" title={f.note}>
              <input type="radio" name="yt" disabled={off} checked={sel === f.id} onChange={() => setSel(f.id)} />
              <span className="opt-h">{ytLabel(f)}</span>
              <span className="opt-c">
                {f.ext}
                {f.videoOnly ? ` · ${tr('ytdlp.videoOnly')}` : ''}
                {off ? ` · ${tr('ytdlp.needMerge')}` : ''}
              </span>
              <span className="opt-s">{f.bytes ? `${f.approx ? '~' : ''}${fmtBytes(lang, f.bytes)}` : ''}</span>
            </label>
          )
        })}
      </div>
      {listing.playlist && (
        <label className="chk" data-testid="ytdlp-playlist">
          <input type="checkbox" checked={pl} onChange={(e) => setPl(e.target.checked)} /> {tr('ytdlp.playlist')}
          {listing.playlist.count ? ` (${listing.playlist.count})` : ''}
          {listing.playlist.title ? ` · ${listing.playlist.title}` : ''}
        </label>
      )}
      <div className="dlg-actions">
        <button className="dl-btn" onClick={() => window.oqim.modalClose()}>
          {tr('quality.cancel')}
        </button>
        <button className="dl-btn primary" disabled={busy} onClick={start} data-testid="ytdlp-go">
          {tr('quality.go')}
        </button>
      </div>
    </div>
  )
}

function FirstRun(): React.JSX.Element {
  const { tr } = useTr()
  return (
    <div className="dialog" role="dialog" aria-label={tr('firstrun.title')} data-testid="firstrun-dialog">
      <h2>{tr('firstrun.title')}</h2>
      <p>{tr('firstrun.text')}</p>
      <div className="dlg-actions">
        <button className="dl-btn primary" onClick={() => window.oqim.ackFirstRun()} data-testid="firstrun-ok">
          {tr('firstrun.ok')}
        </button>
      </div>
    </div>
  )
}

export default function ModalPage(): React.JSX.Element {
  const { lang } = useTr()
  const [msg, setMsg] = useState<ModalMessage | null>(null)
  useEffect(() => {
    let alive = true
    void window.oqim.modalPending().then((m) => alive && m && setMsg(m))
    const off = window.oqim.onModal((m) => setMsg(m))
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.oqim.modalClose()
    }
    window.addEventListener('keydown', key)
    return () => {
      alive = false
      off()
      window.removeEventListener('keydown', key)
    }
  }, [])
  if (!msg) return <div />
  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        // fon bosilganda yopiladi (birinchi ochilish eslatmasidan tashqari — u tasdiqni talab qiladi)
        if (e.target === e.currentTarget && msg.kind === 'quality') window.oqim.modalClose()
      }}
    >
      {msg.kind === 'quality' ? (
        <Quality key={msg.offer.entries.map((e) => e.id).join()} offer={msg.offer} lang={lang} />
      ) : msg.kind === 'ytdlp' ? (
        <Ytdlp key={`${msg.state.tabId}:${msg.state.phase}`} state={msg.state} lang={lang} />
      ) : (
        <FirstRun />
      )}
    </div>
  )
}

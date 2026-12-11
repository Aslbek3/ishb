import { useEffect, useState } from 'react'
import type { ModalMessage } from '@shared/types'
import type { QualityEntry, QualityOffer } from '@shared/capture'
import type { Lang } from '@shared/i18n'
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
  const [entryId, setEntryId] = useState(offer.entries[0]?.id ?? '')
  const entry: QualityEntry | undefined = offer.entries.find((e) => e.id === entryId) ?? offer.entries[0]
  const [opt, setOpt] = useState(0)
  const [aud, setAud] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setOpt(0)
    setAud(0)
  }, [entryId])
  if (!entry) return <></>
  const start = (force: boolean): void => {
    setBusy(true)
    void window.oqim
      .qualityStart({ tabId: offer.tabId, entryId: entry.id, optionIdx: opt, audioIdx: entry.audios.length ? aud : null, force })
      .then((task) => {
        if (!task) window.oqim.modalClose()
      })
  }
  const label = (o: QualityEntry['options'][number]): string =>
    o.height ? `${o.height}p` : entry.kind === 'file' ? tr('quality.original') : tr('quality.unknown')
  return (
    <div className="dialog" role="dialog" aria-label={tr('quality.title')} data-testid="quality-dialog">
      <h2>{tr('quality.title')}</h2>
      <div className="dlg-sub" title={offer.pageUrl}>
        {offer.title}
      </div>
      {offer.entries.length > 1 && (
        <select className="field" value={entry.id} onChange={(e) => setEntryId(e.target.value)} aria-label={tr('quality.entry')}>
          {offer.entries.map((e, i) => (
            <option key={e.id} value={e.id}>
              {tr('quality.entry')} {i + 1}: {e.kind.toUpperCase()} · {e.host}
            </option>
          ))}
        </select>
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
              <select value={aud} onChange={(e) => setAud(Number(e.target.value))}>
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
      <div className="dlg-actions">
        <button className="dl-btn" onClick={() => window.oqim.modalClose()}>
          {tr('quality.cancel')}
        </button>
        {entry.drm ? (
          <button className="dl-btn danger" disabled={busy} onClick={() => start(true)} data-testid="drm-try">
            {tr('quality.drmTry')}
          </button>
        ) : (
          <button className="dl-btn primary" disabled={busy || entry.options.length === 0} onClick={() => start(false)} data-testid="quality-go">
            {tr('quality.go')}
          </button>
        )}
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
      {msg.kind === 'quality' ? <Quality key={msg.offer.entries.map((e) => e.id).join()} offer={msg.offer} lang={lang} /> : <FirstRun />}
    </div>
  )
}

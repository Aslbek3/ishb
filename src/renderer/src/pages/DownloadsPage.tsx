import { useEffect, useState } from 'react'
import type { DownloadTask } from '@shared/download'
import type { I18nKey, Lang } from '@shared/i18n'
import { EngineBanner, fileName, fmtBytes, fmtEta, fmtSpeed, isFinished, siteOf, useDownloads, useTr } from '../lib'
import { Icon, type IconName } from '../icons'

function Row({ d, lang, tr }: { d: DownloadTask; lang: Lang; tr: (k: I18nKey) => string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const waitSec = d.status === 'active' && d.waitUntil ? Math.max(0, Math.ceil((d.waitUntil - now) / 1000)) : 0
  useEffect(() => {
    if (!d.waitUntil || d.status !== 'active') return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [d.waitUntil, d.status])
  const running = d.status === 'active'
  const errText = d.status === 'failed' && d.errorCode ? tr(('error.' + d.errorCode) as I18nKey) : ''
  const copyError = (): void => {
    const text = [errText, d.errorCode ?? '', d.errorDetail ?? '', d.logFile ? `${tr('download.logFile')}: ${d.logFile}` : '']
      .filter(Boolean)
      .join('\n')
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const notMp4 = d.status === 'done' && (d.outputPath.toLowerCase().endsWith('.ts') || d.warnings.includes('UNSUPPORTED_CODEC'))
  const indeterminate = running && d.progress === null
  const pct = Math.round((d.progress ?? 0) * 100)
  const eta = running && d.speed > 0 && d.totalBytes ? fmtEta(lang, (d.totalBytes - d.bytesDone) / d.speed) : ''
  const tileIcon: IconName = d.status === 'failed' ? 'alert' : d.status === 'done' ? 'play' : 'film'
  return (
    <div className="dl-row" data-testid="dl-row" data-status={d.status}>
      <button
        className={'dl-tile ' + d.status}
        tabIndex={d.status === 'done' ? 0 : -1}
        aria-label={d.status === 'done' ? tr('pages.watch') : undefined}
        onClick={d.status === 'done' ? () => window.oqim.openInternal('player', d.id) : undefined}
      >
        <Icon name={tileIcon} size={22} fill={tileIcon === 'play'} />
      </button>
      <div className="dl-main">
        <div className="dl-top">
          <span
            className={'dl-title' + (d.status === 'done' ? ' link' : '')}
            title={d.outputPath || d.title}
            onClick={d.status === 'done' ? () => window.oqim.openInternal('player', d.id) : undefined}
          >
            {fileName(d)}
          </span>
          <span className="dl-site">{siteOf(d)}</span>
          <span className={'dl-status ' + d.status}>{tr(`download.status.${d.status}` as I18nKey)}</span>
          {notMp4 && (
            <span className="badge warn" title={tr('download.notMp4Hint')}>
              {tr('download.notMp4')}
            </span>
          )}
          {d.warnings.includes('REMUX_JS_FALLBACK') && (
            <span className="badge info" title={tr('download.jsFallbackHint')}>
              {tr('download.jsFallback')}
            </span>
          )}
          {d.warnings.includes('RESUMED_FROM_SCRATCH') && <span className="badge info">{tr('error.RESUMED_FROM_SCRATCH')}</span>}
        </div>
        {!isFinished(d.status) && d.status !== 'failed' && (
          <div className={'dl-bar' + (indeterminate ? ' indeterminate' : '')}>
            <div className="dl-fill" style={indeterminate ? undefined : { width: `${pct}%` }} />
          </div>
        )}
        <div className="dl-meta">
          {d.status === 'done' || d.status === 'cancelled' ? (
            d.bytesDone > 0 || d.totalBytes ? fmtBytes(lang, d.bytesDone || (d.totalBytes ?? 0)) : ''
          ) : d.status === 'failed' && d.bytesDone === 0 ? (
            ''
          ) : (
            <>
              {d.progress !== null ? `${pct}% · ` : ''}
              {fmtBytes(lang, d.bytesDone)} / {d.totalBytes ? fmtBytes(lang, d.totalBytes) : tr('download.unknownSize')}
              {running && d.speed > 0 ? ` · ${fmtSpeed(lang, d.speed)}` : ''}
              {eta ? ` · ${eta} ${tr('download.left')}` : ''}
              {waitSec > 0 ? ` · ${tr('download.throttled').replace('{n}', String(waitSec))}` : ''}
            </>
          )}
        </div>
        {errText && (
          <div className="dl-error" title={d.errorDetail ?? undefined}>
            {errText}
          </div>
        )}
        {notMp4 && <div className="dl-meta dl-hint">{tr('download.notMp4Hint')}</div>}
      </div>
      <div className="dl-actions">
        {d.status === 'done' && (
          <>
            <button className="dl-btn primary" data-act="watch" onClick={() => window.oqim.openInternal('player', d.id)}>
              <Icon name="play" size={15} fill />
              {tr('pages.watch')}
            </button>
            <button className="dl-btn" data-act="folder" onClick={() => void window.oqim.openFolder(d.id)}>
              <Icon name="folder" size={15} />
              {tr('pages.folder')}
            </button>
            <button className="dl-btn icon-only" data-act="external" title={tr('player.external')} aria-label={tr('player.external')} onClick={() => void window.oqim.openExternal(d.id)}>
              <Icon name="external" size={15} />
            </button>
          </>
        )}
        {running && (
          <button className="dl-btn" data-act="pause" onClick={() => void window.oqim.downloadPause(d.id)}>
            <Icon name="pause" size={15} />
            {tr('download.pause')}
          </button>
        )}
        {d.status === 'failed' && (
          <button className="dl-btn icon-only" data-act="copy-error" title={tr('download.copyError')} aria-label={tr('download.copyError')} onClick={copyError}>
            <Icon name={copied ? 'check' : 'copy'} size={15} />
          </button>
        )}
        {(d.status === 'paused' || d.status === 'failed') && (
          <button className="dl-btn primary" data-act="resume" onClick={() => void window.oqim.downloadResume(d.id)}>
            <Icon name={d.status === 'failed' ? 'retry' : 'play'} size={15} fill={d.status !== 'failed'} />
            {d.status === 'failed' ? tr('download.retry') : tr('download.resume')}
          </button>
        )}
        {(d.status === 'active' || d.status === 'paused' || d.status === 'queued') && (
          <button className="dl-btn icon-only" data-act="cancel" title={tr('download.cancel')} aria-label={tr('download.cancel')} onClick={() => void window.oqim.downloadCancel(d.id)}>
            <Icon name="close" size={15} />
          </button>
        )}
      </div>
    </div>
  )
}

export default function DownloadsPage(): React.JSX.Element {
  const { lang, tr } = useTr()
  const { tasks, engine } = useDownloads()
  const sorted = [...tasks].sort((a, b) => b.createdAt - a.createdAt)
  const live = sorted.filter((d) => !isFinished(d.status) && d.status !== 'failed')
  const failed = sorted.filter((d) => d.status === 'failed')
  const fin = sorted.filter((d) => isFinished(d.status))
  const section = (title: string, list: DownloadTask[], key: string): React.JSX.Element | null =>
    list.length === 0 ? null : (
      <section className="dl-section" data-section={key}>
        <h2>
          {title} <span className="count">{list.length}</span>
        </h2>
        {list.map((d) => (
          <Row key={d.id} d={d} lang={lang} tr={tr} />
        ))}
      </section>
    )
  return (
    <div className="page wide">
      <div className="page-head">
        <h1>{tr('downloads.title')}</h1>
        {failed.length + fin.length > 0 && (
          <button className="dl-btn" data-act="clear" title={tr('downloads.clearHint')} onClick={() => void window.oqim.downloadClear()}>
            <Icon name="trash" size={15} />
            {tr('downloads.clear')}
          </button>
        )}
        <button className="dl-btn" onClick={() => window.oqim.openInternal('history')}>
          <Icon name="history" size={15} />
          {tr('downloads.openHistory')}
        </button>
        <button className="dl-btn" onClick={() => window.oqim.openInternal('settings')}>
          <Icon name="settings" size={15} />
          {tr('settings.title')}
        </button>
      </div>
      <EngineBanner engine={engine} tr={tr} />
      {sorted.length === 0 ? (
        <div className="empty-state" data-testid="dl-empty">
          <div className="empty-ico">
            <Icon name="download" size={34} />
          </div>
          <p className="empty-title">{tr('downloads.empty')}</p>
          <p className="empty-text">{tr('downloads.emptyHint')}</p>
        </div>
      ) : (
        <>
          {section(tr('downloads.active'), live, 'active')}
          {section(tr('downloads.failed'), failed, 'failed')}
          {section(tr('downloads.finished'), fin, 'finished')}
        </>
      )}
    </div>
  )
}

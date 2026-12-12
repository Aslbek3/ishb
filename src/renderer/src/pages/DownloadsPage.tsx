import { useState } from 'react'
import type { DownloadTask } from '@shared/download'
import type { I18nKey, Lang } from '@shared/i18n'
import { EngineBanner, fileName, fmtBytes, fmtSpeed, isFinished, siteOf, useDownloads, useTr } from '../lib'

function Row({ d, lang, tr }: { d: DownloadTask; lang: Lang; tr: (k: I18nKey) => string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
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
  return (
    <div className="dl-row" data-testid="dl-row" data-status={d.status}>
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
        {!isFinished(d.status) && (
          <div className={'dl-bar' + (indeterminate ? ' indeterminate' : '')}>
            <div className="dl-fill" style={indeterminate ? undefined : { width: `${pct}%` }} />
          </div>
        )}
        <div className="dl-meta">
          {d.progress !== null && !isFinished(d.status) ? `${pct}% · ` : ''}
          {fmtBytes(lang, d.bytesDone)} / {d.totalBytes ? fmtBytes(lang, d.totalBytes) : tr('download.unknownSize')}
          {running && d.speed > 0 ? ` · ${fmtSpeed(lang, d.speed)}` : ''}
          {errText ? ` · ${errText}` : ''}
          {notMp4 && <span className="dl-hint"> · {tr('download.notMp4Hint')}</span>}
        </div>
      </div>
      <div className="dl-actions">
        {d.status === 'done' && (
          <>
            <button className="dl-btn" data-act="watch" onClick={() => window.oqim.openInternal('player', d.id)}>
              {tr('pages.watch')}
            </button>
            <button className="dl-btn" data-act="folder" onClick={() => void window.oqim.openFolder(d.id)}>
              {tr('pages.folder')}
            </button>
            <button className="dl-btn" data-act="external" onClick={() => void window.oqim.openExternal(d.id)}>
              {tr('pages.external')}
            </button>
          </>
        )}
        {running && (
          <button className="dl-btn" data-act="pause" onClick={() => void window.oqim.downloadPause(d.id)}>
            {tr('download.pause')}
          </button>
        )}
        {d.status === 'failed' && (
          <button className="dl-btn" data-act="copy-error" onClick={copyError}>
            {copied ? tr('download.copied') : tr('download.copyError')}
          </button>
        )}
        {(d.status === 'paused' || d.status === 'failed') && (
          <button className="dl-btn" data-act="resume" onClick={() => void window.oqim.downloadResume(d.id)}>
            {tr('download.resume')}
          </button>
        )}
        {(d.status === 'active' || d.status === 'paused' || d.status === 'queued') && (
          <button className="dl-btn" data-act="cancel" onClick={() => void window.oqim.downloadCancel(d.id)}>
            {tr('download.cancel')}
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
  const live = sorted.filter((d) => !isFinished(d.status))
  const fin = sorted.filter((d) => isFinished(d.status))
  return (
    <div className="page wide">
      <div className="page-head">
        <h1>{tr('downloads.title')}</h1>
        <button className="dl-btn" onClick={() => window.oqim.openInternal('history')}>
          {tr('downloads.openHistory')}
        </button>
        <button className="dl-btn" onClick={() => window.oqim.openInternal('settings')}>
          {tr('settings.title')}
        </button>
      </div>
      <EngineBanner engine={engine} tr={tr} />
      {sorted.length === 0 ? (
        <p className="empty" data-testid="dl-empty">
          {tr('downloads.empty')}
        </p>
      ) : (
        <>
          {live.length > 0 && <h2>{tr('downloads.active')}</h2>}
          {live.map((d) => (
            <Row key={d.id} d={d} lang={lang} tr={tr} />
          ))}
          {fin.length > 0 && <h2>{tr('downloads.finished')}</h2>}
          {fin.map((d) => (
            <Row key={d.id} d={d} lang={lang} tr={tr} />
          ))}
        </>
      )}
    </div>
  )
}

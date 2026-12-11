import { t, type I18nKey, type Lang } from '@shared/i18n'
import type { BinaryProgressEvent, DownloadTask, EngineInfo } from '@shared/download'

export const isActiveStatus = (s: DownloadTask['status']): boolean => s === 'active' || s === 'queued'

function fmtBytes(lang: Lang, n: number): string {
  const mb = n / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} ${t(lang, 'unit.gb')}`
  if (mb >= 1) return `${mb.toFixed(1)} ${t(lang, 'unit.mb')}`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} ${t(lang, 'unit.kb')}`
  return `${n} ${t(lang, 'unit.b')}`
}

function fmtSpeed(lang: Lang, bps: number): string {
  const mb = bps / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1)} ${t(lang, 'unit.mbs')}` : `${(bps / 1024).toFixed(0)} ${t(lang, 'unit.kbs')}`
}

function fileName(task: DownloadTask): string {
  const base = task.outputPath.split(/[\\/]/).pop()
  return base || task.title
}

interface Props {
  lang: Lang
  tasks: DownloadTask[]
  engine: EngineInfo | null
  binary: BinaryProgressEvent | null
}

export default function Downloads({ lang, tasks, engine, binary }: Props): React.JSX.Element {
  const tr = (key: I18nKey): string => t(lang, key)
  const sorted = [...tasks].sort((a, b) => b.createdAt - a.createdAt)
  return (
    <div className="downloads">
      {engine?.remuxEngine === 'js' && (
        <div className="dl-banner warn" title={engine.detail ? `${tr('engine.fallbackHint')}\n${engine.detail}` : tr('engine.fallbackHint')}>
          {tr('engine.fallback')}
        </div>
      )}
      {binary && (
        <div className="dl-banner info">
          {tr('bin.downloading')}: {binary.name} ({tr(`bin.phase.${binary.phase}` as I18nKey)}
          {binary.total ? `, ${Math.round((binary.received / binary.total) * 100)}%` : ''})
        </div>
      )}
      {sorted.length === 0 ? (
        <span className="empty dl-empty">{tr('downloads.empty')}</span>
      ) : (
        sorted.map((d) => {
          const running = d.status === 'active'
          const notMp4 =
            d.status === 'done' && (d.outputPath.toLowerCase().endsWith('.ts') || d.warnings.includes('UNSUPPORTED_CODEC'))
          const indeterminate = running && d.progress === null
          return (
            <div key={d.id} className="dl-row">
              <div className="dl-main">
                <div className="dl-top">
                  <span className="dl-title" title={d.outputPath || d.title}>
                    {fileName(d)}
                  </span>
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
                </div>
                {d.status !== 'done' && (
                  <div className={'dl-bar' + (indeterminate ? ' indeterminate' : '')}>
                    <div className="dl-fill" style={indeterminate ? undefined : { width: `${Math.round((d.progress ?? 0) * 100)}%` }} />
                  </div>
                )}
                <div className="dl-meta">
                  {fmtBytes(lang, d.bytesDone)} / {d.totalBytes ? fmtBytes(lang, d.totalBytes) : tr('download.unknownSize')}
                  {running && d.speed > 0 ? ` · ${fmtSpeed(lang, d.speed)}` : ''}
                  {d.status === 'failed' && d.errorCode ? ` · ${tr(('error.' + d.errorCode) as I18nKey)}` : ''}
                  {notMp4 && <span className="dl-hint"> · {tr('download.notMp4Hint')}</span>}
                </div>
              </div>
              <div className="dl-actions">
                {running && (
                  <button className="dl-btn" onClick={() => void window.oqim.downloadPause(d.id)}>
                    {tr('download.pause')}
                  </button>
                )}
                {(d.status === 'paused' || d.status === 'failed') && (
                  <button className="dl-btn" onClick={() => void window.oqim.downloadResume(d.id)}>
                    {tr('download.resume')}
                  </button>
                )}
                {(d.status === 'active' || d.status === 'paused' || d.status === 'queued') && (
                  <button className="dl-btn" onClick={() => void window.oqim.downloadCancel(d.id)}>
                    {tr('download.cancel')}
                  </button>
                )}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}

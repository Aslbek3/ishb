import { fmtSpeed, isLive, siteOf, fileName, useDownloads, useTr } from '../lib'

/** Pastki o'ng burchakdagi kichik jonli indikator (foiz, tezlik, "Batafsil"). */
export default function IndicatorPage(): React.JSX.Element {
  const { lang, tr } = useTr()
  const { tasks } = useDownloads()
  const live = tasks.filter((d) => isLive(d.status))
  const cur = live.find((d) => d.status === 'active') ?? live[0]
  if (!cur) return <div />
  const pct = cur.progress === null ? null : Math.round(cur.progress * 100)
  return (
    <div className="indicator" data-testid="indicator">
      <div className="ind-top">
        <span className="ind-name" title={fileName(cur)}>
          {fileName(cur) || siteOf(cur)}
        </span>
        {live.length > 1 && <span className="badge info">+{live.length - 1}</span>}
      </div>
      <div className={'dl-bar' + (pct === null ? ' indeterminate' : '')}>
        <div className="dl-fill" style={pct === null ? undefined : { width: `${pct}%` }} />
      </div>
      <div className="ind-bottom">
        <span data-testid="ind-text">
          {pct === null ? '…' : `${pct}%`}
          {cur.speed > 0 ? ` · ${fmtSpeed(lang, cur.speed)}` : ''}
        </span>
        <button className="dl-btn" onClick={() => window.oqim.openInternal('downloads')}>
          {tr('indicator.details')}
        </button>
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import type { HistoryItem } from '@shared/types'
import type { I18nKey } from '@shared/i18n'
import { useTr } from '../lib'

export default function HistoryPage(): React.JSX.Element {
  const { tr } = useTr()
  const [items, setItems] = useState<HistoryItem[]>([])
  const [missing, setMissing] = useState<Record<string, boolean>>({})
  useEffect(() => {
    let alive = true
    const load = (): void => void window.oqim.historyGet().then((l) => alive && setItems(l))
    load()
    // yangi tugaganlar tarixga tushishi uchun progress hodisasida qayta o'qiladi
    const off = window.oqim.onDownloadProgress((e) => (e.status === 'done' || e.status === 'cancelled') && setTimeout(load, 300))
    return () => {
      alive = false
      off()
    }
  }, [])
  const openFolder = async (id: string): Promise<void> => {
    if (!(await window.oqim.openFolder(id))) setMissing((m) => ({ ...m, [id]: true }))
  }
  return (
    <div className="page">
      <div className="page-head">
        <h1>{tr('history.title')}</h1>
      </div>
      {items.length === 0 ? (
        <p className="empty" data-testid="hist-empty">
          {tr('history.empty')}
        </p>
      ) : (
        items.map((h) => (
          <div key={h.id} className="dl-row" data-testid="hist-row" data-status={h.status}>
            <div className="dl-main">
              <div className="dl-top">
                <span className="dl-title" title={h.filePath ?? h.title}>
                  {h.filePath ? (h.filePath.split(/[\\/]/).pop() ?? h.title) : h.title}
                </span>
                <span className={'dl-status ' + (h.status === 'done' ? 'done' : 'failed')}>{tr(`history.status.${h.status}` as I18nKey)}</span>
              </div>
              <div className="dl-meta">
                {new Date(h.createdAt).toLocaleString()}
                {missing[h.id] ? ` · ${tr('history.missing')}` : ''}
              </div>
            </div>
            {h.status === 'done' && h.filePath && (
              <div className="dl-actions">
                <button className="dl-btn" data-act="folder" onClick={() => void openFolder(h.id)}>
                  {tr('history.openFolder')}
                </button>
                <button className="dl-btn" data-act="open" onClick={() => window.oqim.openInternal('player', h.id)}>
                  {tr('history.open')}
                </button>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import type { BrowseEntry, HistoryItem } from '@shared/types'
import type { I18nKey } from '@shared/i18n'
import { useTr } from '../lib'

function SitesTab(): React.JSX.Element {
  const { tr } = useTr()
  const [entries, setEntries] = useState<BrowseEntry[]>([])
  const [q, setQ] = useState('')
  const load = (): void => void window.oqim.browseHistoryGet().then(setEntries)
  useEffect(load, [])
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = needle ? entries.filter((e) => e.title.toLowerCase().includes(needle) || e.url.toLowerCase().includes(needle)) : entries
    const map = new Map<string, BrowseEntry[]>()
    for (const e of list) {
      const k = new Date(e.visitedAt).toDateString()
      map.set(k, [...(map.get(k) ?? []), e])
    }
    return [...map.entries()]
  }, [entries, q])
  const dayLabel = (k: string): string => {
    const today = new Date()
    if (k === today.toDateString()) return tr('pages.today')
    if (k === new Date(today.getTime() - 86400000).toDateString()) return tr('pages.yesterday')
    return new Date(k).toLocaleDateString()
  }
  const remove = (id: string): void => {
    setEntries((l) => l.filter((e) => e.id !== id))
    void window.oqim.browseHistoryRemove(id)
  }
  const clear = (): void => {
    if (!window.confirm(tr('pages.clearConfirm'))) return
    setEntries([])
    void window.oqim.browseHistoryClear()
  }
  return (
    <>
      <div className="hist-bar">
        <input className="hist-search" data-testid="site-search" placeholder={tr('pages.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="dl-btn" data-testid="site-clear" onClick={clear} disabled={entries.length === 0}>
          {tr('pages.clearAll')}
        </button>
      </div>
      {groups.length === 0 ? (
        <p className="empty" data-testid="site-empty">
          {tr('pages.sitesEmpty')}
        </p>
      ) : (
        groups.map(([k, list]) => (
          <div key={k}>
            <div className="day-h">{dayLabel(k)}</div>
            {list.map((e) => (
              <div key={e.id} className="site-row" data-testid="site-row" onClick={() => window.oqim.navigate(e.url)}>
                <span className="site-time">{new Date(e.visitedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <div className="site-main">
                  <div className="site-title">{e.title || e.url}</div>
                  <div className="site-url">{e.url}</div>
                </div>
                <button
                  className="site-x"
                  title={tr('pages.remove')}
                  onClick={(ev) => {
                    ev.stopPropagation()
                    remove(e.id)
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ))
      )}
    </>
  )
}

function DownloadsTab(): React.JSX.Element {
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
  if (items.length === 0) {
    return (
      <p className="empty" data-testid="hist-empty">
        {tr('history.empty')}
      </p>
    )
  }
  return (
    <>
      {items.map((h) => (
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
      ))}
    </>
  )
}

export default function HistoryPage(): React.JSX.Element {
  const { tr } = useTr()
  const [tab, setTab] = useState<'downloads' | 'sites'>('downloads')
  return (
    <div className="page wide">
      <div className="page-head">
        <h1>{tr('history.title')}</h1>
      </div>
      <div className="seg">
        <button className={tab === 'sites' ? 'on' : ''} data-testid="tab-sites" onClick={() => setTab('sites')}>
          {tr('pages.tabSites')}
        </button>
        <button className={tab === 'downloads' ? 'on' : ''} data-testid="tab-downloads" onClick={() => setTab('downloads')}>
          {tr('pages.tabDownloads')}
        </button>
      </div>
      {tab === 'sites' ? <SitesTab /> : <DownloadsTab />}
    </div>
  )
}

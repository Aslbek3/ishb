import { useEffect, useState } from 'react'
import type { HistoryItem } from '@shared/types'
import { useTr } from '../lib'

const NATIVE = /\.(mp4|webm|m4v)$/i

export default function PlayerPage(): React.JSX.Element {
  const { tr } = useTr()
  const id = new URLSearchParams(location.search).get('id') ?? ''
  const [item, setItem] = useState<HistoryItem | null | undefined>(undefined)
  useEffect(() => {
    void window.oqim.historyGet().then((l) => setItem(l.find((h) => h.id === id) ?? null))
  }, [id])
  if (item === undefined) return <div className="page" />
  const file = item?.filePath ?? null
  if (!item || !file) {
    return (
      <div className="page">
        <p className="empty">{tr('player.notFound')}</p>
      </div>
    )
  }
  const name = file.split(/[\\/]/).pop() ?? item.title
  return (
    <div className="page player">
      <div className="page-head">
        <h1 title={file}>{name}</h1>
      </div>
      {NATIVE.test(file) ? (
        <video className="video" controls autoPlay src={`oqim-media://file/${encodeURIComponent(id)}`} />
      ) : (
        <div className="dl-banner warn" data-testid="ts-warning">
          {tr('player.tsWarn')}
        </div>
      )}
      <div className="page-actions">
        <button className="dl-btn" onClick={() => void window.oqim.openExternal(id)}>
          {tr('player.external')}
        </button>
        <button className="dl-btn" onClick={() => void window.oqim.openFolder(id)}>
          {tr('history.openFolder')}
        </button>
      </div>
    </div>
  )
}

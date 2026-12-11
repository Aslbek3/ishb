import { useEffect, useState } from 'react'
import type { HistoryItem } from '@shared/types'
import { useTr } from '../lib'

const NATIVE = /\.(mp4|webm|m4v)$/i

function fmtDur(s: number): string {
  const t = Math.round(s)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = String(t % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export default function PlayerPage(): React.JSX.Element {
  const { tr } = useTr()
  const id = new URLSearchParams(location.search).get('id') ?? ''
  const [item, setItem] = useState<HistoryItem | null | undefined>(undefined)
  const [meta, setMeta] = useState<{ dur: number; w: number; h: number } | null>(null)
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
  const native = NATIVE.test(file)
  return (
    <div className="page player">
      <div className="page-head">
        <button className="dl-btn" onClick={() => history.back()}>
          {tr('pages.back')}
        </button>
        <h1 title={file}>{name}</h1>
        <button className="dl-btn" onClick={() => void window.oqim.openFolder(id)}>
          {tr('pages.folder')}
        </button>
        <button className={'dl-btn' + (native ? '' : ' primary')} onClick={() => void window.oqim.openExternal(id)}>
          {tr('pages.external')}
        </button>
      </div>
      {meta && (
        <div className="player-info">
          <span>
            {tr('pages.duration')}: {fmtDur(meta.dur)}
          </span>
          {meta.w > 0 && (
            <span>
              {tr('pages.resolution')}: {meta.w}×{meta.h}
            </span>
          )}
        </div>
      )}
      {native ? (
        <video
          className="video"
          controls
          autoPlay
          src={`oqim-media://file/${encodeURIComponent(id)}`}
          onLoadedMetadata={(e) => setMeta({ dur: e.currentTarget.duration, w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        />
      ) : (
        <div className="player-cant" data-testid="ts-warning">
          <div>{tr('player.tsWarn')}</div>
          <button className="dl-btn big" onClick={() => void window.oqim.openExternal(id)}>
            {tr('player.external')}
          </button>
        </div>
      )}
    </div>
  )
}

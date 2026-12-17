import { useTr } from '../lib'
import { Icon } from '../icons'
import Controls from '../player/Controls'
import Playlist from '../player/Playlist'
import { usePlayer } from '../player/usePlayer'
import '../player/player.css'

export default function PlayerPage(): React.JSX.Element {
  const { tr } = useTr()
  const id = new URLSearchParams(location.search).get('id') ?? ''
  const c = usePlayer(id, tr)
  const { phase, video } = c
  // xato holatida ham element qoladi: xato oynasi uning ustida chiqadi (kodek xatosidan keyin ham metadata o'qilgan bo'ladi)
  const showVideo = phase === 'ready' || phase === 'loading' || phase === 'preparing' || (phase === 'error' && !!c.src)
  const showList = c.listOpen && !c.fs
  const hideUi = c.idle && !video.paused && !c.menuOpen

  return (
    <div
      className={'pl-root' + (c.fs ? ' fs' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        c.setDragging(true)
      }}
      onDragLeave={() => c.setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        c.setDragging(false)
        const f = e.dataTransfer.files[0]
        if (f) c.dropFile(f)
      }}
    >
      {!c.fs && (
        <div className="pl-head">
          <button className="pl-btn txt" onClick={() => history.back()}>
            <Icon name="back" size={18} /> {tr('pages.back')}
          </button>
          <h1 title={c.cur?.name}>{c.cur?.name ?? tr('player.title')}</h1>
          {video.width > 0 && (
            <span className="pl-meta">
              {video.width}×{video.height}
            </span>
          )}
          <button className="pl-btn txt" data-testid="player-open" onClick={c.openFile}>
            <Icon name="folder" size={18} /> {tr('player.open')}
          </button>
          {c.cur && (
            <>
              <button className="pl-btn txt" onClick={c.folder}>
                {tr('pages.folder')}
              </button>
              <button className="pl-btn txt" onClick={c.external}>
                <Icon name="external" size={16} /> {tr('pages.external')}
              </button>
            </>
          )}
          <button className={'pl-btn' + (c.listOpen ? ' on' : '')} title={tr('player.playlistToggle')} onClick={() => c.setListOpen(!c.listOpen)}>
            <Icon name="list" size={20} />
          </button>
        </div>
      )}
      <div className="pl-body">
        <div
          className={'pl-stage' + (hideUi ? ' idle' : '')}
          data-testid="player-stage"
          onMouseMove={c.poke}
          onMouseLeave={() => c.setMenuOpen(false)}
        >
          {showVideo && (
            <video
              ref={c.videoRef}
              className="pl-video"
              src={c.src ?? undefined}
              crossOrigin="anonymous"
              playsInline
              onLoadedMetadata={c.onVideoMeta}
              onError={c.onVideoError}
              onEnded={c.onVideoEnded}
              onClick={c.onVideoClick}
            />
          )}
          {c.caption && (
            <div className={'pl-caption' + (hideUi ? ' low' : '')} data-testid="player-caption">
              {c.caption}
            </div>
          )}
          {phase === 'loading' || (phase === 'ready' && video.waiting && !c.errKey) ? <div className="pl-spinner" data-testid="player-spinner" /> : null}
          {phase === 'preparing' && (
            <div className="pl-center" data-testid="player-preparing">
              <div className="pl-spinner static" />
              <div className="pl-big">
                {tr('player.preparing')}
                {c.prep >= 0 ? ` ${Math.round(c.prep * 100)}%` : ''}
              </div>
              <div className="pl-sub">{tr('player.preparingHint')}</div>
              <button className="pl-btn txt solid" onClick={c.cancelPrepare}>
                {tr('player.cancel')}
              </button>
            </div>
          )}
          {phase === 'idle' && (
            <div className="pl-center" data-testid="player-empty">
              <Icon name="film" size={56} />
              <div className="pl-big">{tr('player.empty')}</div>
              <div className="pl-sub">{tr('player.dropHint')}</div>
              <button className="pl-btn txt solid" onClick={c.openFile}>
                {tr('player.open')}
              </button>
            </div>
          )}
          {phase === 'external' && (
            <div className="pl-center player-cant" data-testid="ts-warning">
              <Icon name="alert" size={48} />
              <div className="pl-big">{tr('player.tsWarn')}</div>
              <button className="pl-btn txt solid big" onClick={c.external}>
                {tr('player.external')}
              </button>
            </div>
          )}
          {phase === 'error' && (
            <div className="pl-center" data-testid="player-error">
              <Icon name="alert" size={48} />
              <div className="pl-big">{c.errKey ? tr(c.errKey) : ''}</div>
              {c.errKey === 'player.notFound' && <div className="pl-sub">{tr('player.notFoundHint')}</div>}
              {c.cur && (
                <button className="pl-btn txt solid" onClick={c.external}>
                  {tr('player.external')}
                </button>
              )}
            </div>
          )}
          {c.toast && (
            <div className="pl-toast" data-testid="player-toast">
              {c.toast}
            </div>
          )}
          {c.dragging && <div className="pl-drop">{tr('player.dropHere')}</div>}
          {phase === 'ready' && <Controls c={c} tr={tr} />}
        </div>
        {showList && (
          <Playlist
            items={c.playlist}
            currentKey={c.cur?.kind === 'history' ? c.cur.key : null}
            autoNext={c.prefs.autoNext}
            tr={tr}
            onPick={c.load}
            onToggleAuto={c.toggleAutoNext}
          />
        )}
      </div>
    </div>
  )
}

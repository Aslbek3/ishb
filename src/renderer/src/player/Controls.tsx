import { useState } from 'react'
import type { I18nKey } from '@shared/i18n'
import { PLAYER_RATES, fmtTime } from '@shared/player'
import { Icon } from '../icons'
import Slider from './Slider'
import type { PlayerController } from './usePlayer'

interface Props {
  c: PlayerController
  tr: (k: I18nKey) => string
}

export default function Controls({ c, tr }: Props): React.JSX.Element {
  const { video, prefs } = c
  const [hover, setHover] = useState<number | null>(null)
  const vol = prefs.muted ? 0 : prefs.volume
  const hasList = c.playlist.length > 1 && c.cur?.kind === 'history'
  return (
    <div className="pl-controls" data-testid="player-controls" onMouseDown={(e) => e.preventDefault()} onMouseMove={c.poke}>
      <div className="pl-seekwrap">
        {hover !== null && video.duration > 0 && (
          <div className="pl-tip" style={{ left: `${hover * 100}%` }}>
            {fmtTime(hover * video.duration)}
          </div>
        )}
        <Slider
          className="pl-seek"
          label="seek"
          testId="player-seek"
          value={video.duration > 0 ? video.time / video.duration : 0}
          buffered={video.duration > 0 ? video.buffered / video.duration : 0}
          onChange={(f) => c.seekTo(f * video.duration)}
          onHover={setHover}
        />
      </div>
      <div className="pl-row">
        <button className="pl-btn" title={tr('player.prev')} disabled={!hasList} onClick={() => c.perform({ type: 'prev' })}>
          <Icon name="skipPrev" size={20} fill />
        </button>
        <button className="pl-btn big" data-testid="player-play" title={tr(video.paused ? 'player.play' : 'player.pause')} onClick={() => c.perform({ type: 'toggle' })}>
          <Icon name={video.paused ? 'play' : 'pause'} size={24} fill={video.paused} />
        </button>
        <button className="pl-btn" title={tr('player.next')} disabled={!hasList} onClick={() => c.perform({ type: 'next' })}>
          <Icon name="skipNext" size={20} fill />
        </button>
        <div className="pl-vol">
          <button className="pl-btn" title={tr(prefs.muted || vol === 0 ? 'player.unmute' : 'player.mute')} onClick={() => c.perform({ type: 'mute' })}>
            <Icon name={vol === 0 ? 'volumeOff' : 'volume'} size={20} />
          </button>
          <Slider className="pl-volslider" label={tr('player.volume')} testId="player-volume" value={vol} onChange={c.setVolume} />
        </div>
        <span className="pl-time" data-testid="player-time">
          {fmtTime(video.time)} / {fmtTime(video.duration)}
        </span>
        <span className="pl-spacer" />
        <div className="pl-menu-wrap">
          <button className="pl-btn txt" data-testid="player-speed" title={tr('player.speed')} onClick={() => c.setMenuOpen(!c.menuOpen)}>
            {prefs.rate}x
          </button>
          {c.menuOpen && (
            <div className="pl-menu" data-testid="player-speed-menu">
              {[...PLAYER_RATES].reverse().map((r) => (
                <button
                  key={r}
                  className={'pl-menu-item' + (r === prefs.rate ? ' on' : '')}
                  onClick={() => {
                    c.setRate(r)
                    c.setMenuOpen(false)
                  }}
                >
                  {r === 1 ? '1x' : `${r}x`}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className={'pl-btn' + (c.subs && c.subsOn ? ' on' : '')} data-testid="player-cc" title={tr('player.captions')} onClick={() => c.perform({ type: 'captions' })}>
          <Icon name="captions" size={20} />
        </button>
        <button className="pl-btn" title={tr('player.captionsPick')} onClick={c.pickSubs}>
          <Icon name="plus" size={18} />
        </button>
        <button className="pl-btn" data-testid="player-frame" title={tr('player.frame')} onClick={(e) => c.saveFrame(e.shiftKey)}>
          <Icon name="camera" size={20} />
        </button>
        <button className="pl-btn" title={tr('player.pip')} onClick={c.pip}>
          <Icon name="pip" size={20} />
        </button>
        <button className="pl-btn" data-testid="player-fs" title={tr(c.fs ? 'player.exitFullscreen' : 'player.fullscreen')} onClick={() => c.perform({ type: 'fullscreen' })}>
          <Icon name={c.fs ? 'fullscreenExit' : 'fullscreen'} size={20} />
        </button>
      </div>
    </div>
  )
}

import type { PlaylistItem } from '@shared/player'
import type { I18nKey } from '@shared/i18n'
import { Icon } from '../icons'

interface Props {
  items: PlaylistItem[]
  currentKey: string | null
  autoNext: boolean
  tr: (k: I18nKey) => string
  onPick: (id: string) => void
  onToggleAuto: () => void
}

export default function Playlist({ items, currentKey, autoNext, tr, onPick, onToggleAuto }: Props): React.JSX.Element {
  return (
    <aside className="pl-list" data-testid="player-playlist">
      <div className="pl-list-head">
        <span>{tr('player.playlist')}</span>
        <button
          className={'pl-btn' + (autoNext ? ' on' : '')}
          title={tr('player.autoNext')}
          aria-pressed={autoNext}
          data-testid="auto-next"
          onClick={onToggleAuto}
        >
          <Icon name="repeat" size={18} />
        </button>
      </div>
      <div className="pl-items">
        {items.length === 0 && <p className="pl-list-empty">{tr('player.playlistEmpty')}</p>}
        {items.map((it) => (
          <button key={it.id} data-testid="pl-item" className={'pl-item' + (it.id === currentKey ? ' cur' : '')} title={it.name} onClick={() => onPick(it.id)}>
            <Icon name={it.id === currentKey ? 'play' : 'film'} size={16} fill={it.id === currentKey} />
            <span>{it.title || it.name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}

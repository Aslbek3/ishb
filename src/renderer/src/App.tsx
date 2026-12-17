import { useEffect, useRef, useState } from 'react'
import { t, type I18nKey, type Lang } from '@shared/i18n'
import type { ShellState, TabInfo } from '@shared/types'
import type { DownloadProgressEvent, DownloadTask } from '@shared/download'
import { isLive } from './lib'
import { Icon, internalIcon } from './icons'

/** Tab ikonkasi: sayt belgisi, ichki sahifa ikonkasi yoki (yuklanmasa) globus. */
function TabIcon({ tab }: { tab: TabInfo }): React.JSX.Element {
  const [broken, setBroken] = useState<string | null>(null)
  const internal = internalIcon(tab.url)
  if (internal) return <Icon name={internal} size={16} className="tab-icon internal" />
  if (tab.favicon && broken !== tab.favicon)
    return <img className="tab-icon" src={tab.favicon} alt="" draggable={false} onError={() => setBroken(tab.favicon)} />
  return <Icon name="globe" size={16} className="tab-icon fallback" />
}

export default function App(): React.JSX.Element {
  const [state, setState] = useState<ShellState | null>(null)
  const [barOpen, setBarOpen] = useState(false)
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [tasks, setTasks] = useState<DownloadTask[]>([])

  useEffect(() => {
    let alive = true
    const api = window.oqim
    void api.downloadList().then((l) => alive && setTasks(l))
    const merge = (e: DownloadProgressEvent): void =>
      setTasks((prev) => {
        const i = prev.findIndex((x) => x.id === e.id)
        if (i < 0) {
          void api.downloadList().then((l) => alive && setTasks(l))
          return prev
        }
        const next = prev.slice()
        next[i] = { ...prev[i], ...e }
        return next
      })
    const offs = [api.onDownloadProgress(merge)]
    return () => {
      alive = false
      offs.forEach((o) => o())
    }
  }, [])

  useEffect(() => {
    let alive = true
    void window.oqim.getState().then((s) => alive && setState(s))
    const off = window.oqim.onState((s) => setState(s))
    return () => {
      alive = false
      off()
    }
  }, [])

  const active = state?.tabs.find((x) => x.id === state.activeId)
  const activeUrl = active?.url ?? ''

  useEffect(() => {
    if (!focused) setText(activeUrl)
  }, [activeUrl, focused, state?.activeId])

  if (!state) return <div className="chrome" />

  const lang: Lang = state.lang
  const tr = (key: I18nKey): string => t(lang, key)
  const starred = activeUrl !== '' && state.bookmarks.some((b) => b.url === activeUrl)

  const liveTasks = tasks.filter((x) => isLive(x.status))
  const activeCount = liveTasks.length
  const known = liveTasks.filter((x) => x.progress !== null)
  const overall = known.length ? known.reduce((a, x) => a + (x.progress ?? 0), 0) / known.length : null
  const isInternal = activeUrl.startsWith('oqim://')
  const secure = activeUrl.startsWith('https://')

  const popup = (kind: 'translate', e: React.MouseEvent<HTMLButtonElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    window.oqim.popupMenu(kind, r.left, r.bottom + 2)
  }

  const toggleBar = (): void => {
    const next = !barOpen
    setBarOpen(next)
    window.oqim.setBookmarksBar(next)
  }

  return (
    <div className="chrome">
      <div className="tabs">
        {state.tabs.map((tab) => (
          <div
            key={tab.id}
            className={'tab' + (tab.id === state.activeId ? ' active' : '')}
            title={tab.title || tr('tab.untitled')}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                window.oqim.closeTab(tab.id)
              } else window.oqim.switchTab(tab.id)
            }}
          >
            {tab.loading ? <span className="spinner" role="status" aria-label={tr('tab.loading')} /> : <TabIcon tab={tab} />}
            <span className="tab-title">{tab.title || tr('tab.untitled')}</span>
            <button
              className="tab-close"
              aria-label={tr('tab.close')}
              title={tr('tab.close')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => window.oqim.closeTab(tab.id)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
        <button className="new-tab" aria-label={tr('tab.new')} title={tr('tab.new')} onClick={() => window.oqim.newTab()}>
          <Icon name="plus" size={18} />
        </button>
      </div>

      <div className="toolbar">
        <button className="icon-btn" disabled={!state.canGoBack} aria-label={tr('nav.back')} title={tr('nav.back')} onClick={() => window.oqim.back()}>
          <Icon name="back" />
        </button>
        <button
          className="icon-btn"
          disabled={!state.canGoForward}
          aria-label={tr('nav.forward')}
          title={tr('nav.forward')}
          onClick={() => window.oqim.forward()}
        >
          <Icon name="forward" />
        </button>
        <button className="icon-btn" aria-label={tr('nav.reload')} title={tr('nav.reload')} onClick={() => window.oqim.reload()}>
          <Icon name="reload" />
        </button>
        <button className="icon-btn" data-testid="nav-home" aria-label={tr('nav.home')} title={tr('nav.home')} onClick={() => window.oqim.goHome()}>
          <Icon name="home" />
        </button>
        <div className={'omnibox' + (focused ? ' focus' : '')}>
          <span className={'omni-ico' + (secure ? ' secure' : '')}>
            <Icon name={isInternal ? 'film' : 'globe'} size={16} />
          </span>
          <input
            ref={inputRef}
            className="address"
            value={text}
            placeholder={tr('nav.addressPlaceholder')}
            aria-label={tr('nav.addressPlaceholder')}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => {
              setFocused(true)
              e.target.select()
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                window.oqim.navigate(text)
                inputRef.current?.blur()
              } else if (e.key === 'Escape') {
                setText(activeUrl)
                inputRef.current?.blur()
              }
            }}
          />
          {!isInternal && activeUrl !== '' && (
            <button
              className={'star-btn' + (starred ? ' on' : '')}
              aria-label={starred ? tr('bookmark.remove') : tr('bookmark.add')}
              title={starred ? tr('bookmark.remove') : tr('bookmark.add')}
              onClick={() => window.oqim.toggleBookmark()}
            >
              <Icon name="star" size={17} fill={starred} />
            </button>
          )}
        </div>
        <button
          className="grab-btn"
          data-testid="ytdlp-btn"
          aria-label={tr('toolbar.ytdlp')}
          title={tr('toolbar.ytdlp')}
          disabled={isInternal}
          onClick={() => window.oqim.ytdlpOpen()}
        >
          <Icon name="grab" size={18} />
          <span>{tr('toolbar.grab')}</span>
        </button>
        <button
          className={'icon-btn' + (activeCount > 0 ? ' busy' : '')}
          data-testid="open-downloads"
          aria-label={tr('downloads.title')}
          title={tr('downloads.title')}
          onClick={() => window.oqim.openInternal('downloads')}
        >
          <Icon name="download" />
          {activeCount > 0 && <span className="badge-count">{activeCount}</span>}
          {activeCount > 0 && (
            <span className={'mini-bar' + (overall === null ? ' indeterminate' : '')}>
              <span style={overall === null ? undefined : { width: `${Math.round(overall * 100)}%` }} />
            </span>
          )}
        </button>
        <span className="tb-sep" />
        <button
          className="icon-btn"
          data-testid="translate-menu"
          aria-label={tr('nav.translate')}
          title={tr('nav.translate')}
          disabled={isInternal || activeUrl === ''}
          onClick={(e) => popup('translate', e)}
        >
          <Icon name="translate" />
        </button>
        <button
          className={'icon-btn' + (barOpen ? ' toggled' : '')}
          aria-label={tr('bookmark.bar')}
          title={tr('bookmark.bar')}
          aria-pressed={barOpen}
          onClick={toggleBar}
        >
          <Icon name="bookmarks" />
        </button>
        <button
          className="icon-btn"
          data-testid="open-history"
          aria-label={tr('toolbar.history')}
          title={tr('toolbar.history')}
          onClick={() => window.oqim.openInternal('history')}
        >
          <Icon name="history" />
        </button>
        <button
          className="icon-btn"
          data-testid="open-settings"
          aria-label={tr('toolbar.settings')}
          title={tr('toolbar.settings')}
          onClick={() => window.oqim.openInternal('settings')}
        >
          <Icon name="settings" />
        </button>
      </div>

      {barOpen && (
        <div className="bookmarks">
          {state.bookmarks.length === 0 ? (
            <span className="empty">{tr('bookmark.emptyHint')}</span>
          ) : (
            state.bookmarks.map((b) => (
              <div key={b.id} className="chip">
                <Icon name="globe" size={14} className="chip-ico" />
                <button className="chip-title" title={b.url} onClick={() => window.oqim.openBookmark(b.url)}>
                  {b.title || b.url}
                </button>
                <button className="chip-x" aria-label={tr('bookmark.remove')} title={tr('bookmark.remove')} onClick={() => window.oqim.removeBookmark(b.id)}>
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

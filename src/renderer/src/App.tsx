import { useEffect, useRef, useState } from 'react'
import { t, type I18nKey, type Lang } from '@shared/i18n'
import type { ShellState, TranslateLang } from '@shared/types'
import type { BinaryProgressEvent, DownloadProgressEvent, DownloadTask, EngineInfo } from '@shared/download'
import Downloads, { isActiveStatus } from './Downloads'

const TR_LANGS: TranslateLang[] = ['uz', 'ru', 'en']

export default function App(): React.JSX.Element {
  const [state, setState] = useState<ShellState | null>(null)
  const [barOpen, setBarOpen] = useState(false)
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [dlOpen, setDlOpen] = useState(false)
  const [tasks, setTasks] = useState<DownloadTask[]>([])
  const [engine, setEngine] = useState<EngineInfo | null>(null)
  const [binary, setBinary] = useState<BinaryProgressEvent | null>(null)

  useEffect(() => {
    let alive = true
    const api = window.oqim
    void api.downloadList().then((l) => alive && setTasks(l))
    void api.engineInfo().then((e) => alive && setEngine(e))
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
    const offs = [
      api.onDownloadProgress(merge),
      api.onEngine((e) => setEngine(e)),
      api.onBinaries((e) =>
        setBinary(e.phase === 'verify' || (e.total !== null && e.received >= e.total && e.phase !== 'download') ? null : e)
      )
    ]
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

  const toggleDownloads = (): void => {
    const next = !dlOpen
    setDlOpen(next)
    window.oqim.setDownloadsBar(next)
  }
  const activeCount = tasks.filter((x) => isActiveStatus(x.status)).length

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
            onMouseDown={() => window.oqim.switchTab(tab.id)}
          >
            {tab.favicon ? (
              <img className="tab-icon" src={tab.favicon} alt="" draggable={false} />
            ) : (
              <span className="tab-icon placeholder" />
            )}
            <span className="tab-title">{tab.title || tr('tab.untitled')}</span>
            {tab.loading && <span className="spinner" role="status" aria-label={tr('tab.loading')} />}
            <button
              className="tab-close"
              aria-label={tr('tab.close')}
              title={tr('tab.close')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => window.oqim.closeTab(tab.id)}
            >
              ×
            </button>
          </div>
        ))}
        <button
          className="new-tab"
          aria-label={tr('tab.new')}
          title={tr('tab.new')}
          onClick={() => window.oqim.newTab()}
        >
          +
        </button>
      </div>

      <div className="toolbar">
        <button
          className="icon-btn"
          disabled={!state.canGoBack}
          aria-label={tr('nav.back')}
          title={tr('nav.back')}
          onClick={() => window.oqim.back()}
        >
          ←
        </button>
        <button
          className="icon-btn"
          disabled={!state.canGoForward}
          aria-label={tr('nav.forward')}
          title={tr('nav.forward')}
          onClick={() => window.oqim.forward()}
        >
          →
        </button>
        <button
          className="icon-btn"
          aria-label={tr('nav.reload')}
          title={tr('nav.reload')}
          onClick={() => window.oqim.reload()}
        >
          ⟳
        </button>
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
        <button
          className={'icon-btn' + (starred ? ' on' : '')}
          aria-label={starred ? tr('bookmark.remove') : tr('bookmark.add')}
          title={starred ? tr('bookmark.remove') : tr('bookmark.add')}
          onClick={() => window.oqim.toggleBookmark()}
        >
          {starred ? '★' : '☆'}
        </button>
        {TR_LANGS.map((l) => (
          <button
            key={l}
            className="tr-btn"
            aria-label={tr(`nav.translate.${l}` as I18nKey)}
            title={`${tr('nav.translate')}: ${tr(`translate.${l}` as I18nKey)}`}
            onClick={() => window.oqim.translate(l)}
          >
            {tr(`translate.${l}` as I18nKey)}
          </button>
        ))}
        <button
          className={'icon-btn' + (dlOpen ? ' toggled' : '')}
          aria-label={tr('downloads.title')}
          title={tr('downloads.title')}
          aria-pressed={dlOpen}
          onClick={toggleDownloads}
        >
          ⇩
          {activeCount > 0 && <span className="badge-count">{activeCount}</span>}
        </button>
        <button
          className={'icon-btn' + (barOpen ? ' toggled' : '')}
          aria-label={tr('bookmark.bar')}
          title={tr('bookmark.bar')}
          aria-pressed={barOpen}
          onClick={toggleBar}
        >
          ☰
        </button>
      </div>

      {barOpen && (
        <div className="bookmarks">
          {state.bookmarks.length === 0 ? (
            <span className="empty">{tr('bookmark.empty')}</span>
          ) : (
            state.bookmarks.map((b) => (
              <div key={b.id} className="chip">
                <button className="chip-title" title={b.url} onClick={() => window.oqim.openBookmark(b.url)}>
                  {b.title || b.url}
                </button>
                <button
                  className="chip-x"
                  aria-label={tr('bookmark.remove')}
                  title={tr('bookmark.remove')}
                  onClick={() => window.oqim.removeBookmark(b.id)}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {dlOpen && <Downloads lang={lang} tasks={tasks} engine={engine} binary={binary} />}
    </div>
  )
}

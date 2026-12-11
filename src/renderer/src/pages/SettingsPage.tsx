import { useEffect, useState } from 'react'
import type { BinInfo, SettingsView } from '@shared/types'
import type { EngineInfo, EngineMode, EngineState } from '@shared/download'
import type { I18nKey } from '@shared/i18n'
import { EngineBanner, useTr } from '../lib'

const MODES: EngineMode[] = ['auto', 'js', 'ffmpeg']

export default function SettingsPage(): React.JSX.Element {
  const { tr } = useTr()
  const [s, setS] = useState<SettingsView | null>(null)
  const [tpl, setTpl] = useState('')
  const [adblock, setAdblock] = useState(true)
  const [saved, setSaved] = useState(false)
  const [mode, setMode] = useState<EngineMode>('auto')
  const [bins, setBins] = useState<BinInfo | null>(null)
  const [engine, setEngine] = useState<EngineInfo | null>(null)
  const [checking, setChecking] = useState(false)

  const apply = (v: SettingsView): void => {
    setS(v)
    setTpl(v.fileTemplate)
  }
  const loadBins = (): void => void window.oqim.binInfo().then((b) => (setBins(b), setEngine(b.engine)))
  useEffect(() => {
    void window.oqim.getSettings().then(apply)
    void window.oqim.getEngineMode().then(setMode)
    void window.oqim.getAdblock().then(setAdblock)
    loadBins()
    const offs = [
      window.oqim.onEngine((e) => setEngine(e)),
      // papka keyinroq yo'qolsa ham ogohlantirish chiqadi
      window.oqim.onSettingsWarning(() => void window.oqim.getSettings().then(apply))
    ]
    return () => offs.forEach((o) => o())
  }, [])

  if (!s) return <div className="page" />
  const state = (v: EngineState | undefined): string => (v ? tr(`engine.state.${v}` as I18nKey) : tr('settings.notInstalled'))
  const recheck = (): void => {
    setChecking(true)
    void window.oqim
      .engineRecheck()
      .then(() => loadBins())
      .finally(() => setChecking(false))
  }
  return (
    <div className="page settings">
      <div className="page-head">
        <h1>{tr('settings.title')}</h1>
      </div>
      <EngineBanner engine={engine} tr={tr} />

      <section>
        <h2>{tr('settings.dir')}</h2>
        {s.dirWarning && (
          <div className="dl-banner warn" data-testid="dir-warning">
            {tr('settings.dirWarn')}: {s.dirWarning}
          </div>
        )}
        <div className="row">
          <input className="field" readOnly value={s.effectiveDir} aria-label={tr('settings.dir')} />
          <button className="dl-btn" onClick={() => void window.oqim.chooseDownloadDir().then(apply)}>
            {tr('settings.dirChoose')}
          </button>
          {s.downloadDir && (
            <button className="dl-btn" onClick={() => void window.oqim.resetDownloadDir().then(apply)}>
              {tr('settings.dirReset')}
            </button>
          )}
        </div>
      </section>

      <section>
        <h2>{tr('settings.template')}</h2>
        <div className="row">
          <input
            className="field"
            value={tpl}
            maxLength={120}
            aria-label={tr('settings.template')}
            onChange={(e) => {
              setTpl(e.target.value)
              setSaved(false)
            }}
          />
          <button
            className="dl-btn"
            onClick={() => void window.oqim.saveSettings({ fileTemplate: tpl }).then((v) => (apply(v), setSaved(true)))}
          >
            {tr('settings.save')}
          </button>
          {saved && <span className="dl-status done">{tr('settings.saved')}</span>}
        </div>
        <p className="hint">{tr('settings.templateHint')}</p>
      </section>

      <section>
        <h2>{tr('settings.adblock')}</h2>
        <label className="chk">
          <input
            type="checkbox"
            data-testid="adblock-toggle"
            checked={adblock}
            onChange={(e) => {
              setAdblock(e.target.checked)
              void window.oqim.setAdblock(e.target.checked)
            }}
          />
          {tr('settings.adblock')}
        </label>
        <p className="hint">{tr('settings.adblockHint')}</p>
      </section>

      <section>
        <h2>{tr('engine.mode')}</h2>
        <select
          className="select short"
          value={mode}
          aria-label={tr('engine.mode')}
          onChange={(e) => {
            const m = e.target.value as EngineMode
            setMode(m)
            void window.oqim.setEngineMode(m)
          }}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {tr(`engine.mode.${m}` as I18nKey)}
            </option>
          ))}
        </select>
      </section>

      <section>
        <h2>{tr('settings.bins')}</h2>
        <table className="kv">
          <tbody>
            <tr>
              <td>{tr('settings.ytdlp')}</td>
              <td data-testid="ytdlp-version">{bins?.ytdlp.present ? (bins.ytdlp.version ?? '?') : tr('settings.notInstalled')}</td>
            </tr>
            <tr>
              <td>{tr('settings.ffmpeg')}</td>
              <td data-testid="ffmpeg-state">{state(engine?.ffmpeg)}</td>
            </tr>
            <tr>
              <td>{tr('settings.ffprobe')}</td>
              <td>{state(engine?.ffprobe)}</td>
            </tr>
          </tbody>
        </table>
        <button className="dl-btn" disabled={checking} onClick={recheck}>
          {tr(checking ? 'engine.rechecking' : 'engine.recheck')}
        </button>
      </section>

      <section>
        <button className="dl-btn" onClick={() => window.oqim.showFirstRun()}>
          {tr('settings.firstRun')}
        </button>
      </section>
    </div>
  )
}

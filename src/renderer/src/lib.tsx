import { useEffect, useState } from 'react'
import { t, type I18nKey, type Lang } from '@shared/i18n'
import type { DownloadProgressEvent, DownloadTask, EngineInfo } from '@shared/download'

/** Interfeys tili (qobiq holatidan) va tarjima funksiyasi. */
export function useTr(): { lang: Lang; tr: (key: I18nKey) => string } {
  const [lang, setLang] = useState<Lang>('uz')
  useEffect(() => {
    let alive = true
    void window.oqim.getState().then((s) => alive && setLang(s.lang))
    return () => {
      alive = false
    }
  }, [])
  return { lang, tr: (key) => t(lang, key) }
}

export function fmtBytes(lang: Lang, n: number): string {
  const mb = n / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} ${t(lang, 'unit.gb')}`
  if (mb >= 1) return `${mb.toFixed(1)} ${t(lang, 'unit.mb')}`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} ${t(lang, 'unit.kb')}`
  return `${n} ${t(lang, 'unit.b')}`
}

export function fmtSpeed(lang: Lang, bps: number): string {
  const mb = bps / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1)} ${t(lang, 'unit.mbs')}` : `${(bps / 1024).toFixed(0)} ${t(lang, 'unit.kbs')}`
}

/** Qolgan vaqt: "45 s", "3 daq", "1 soat 5 daq" */
export function fmtEta(lang: Lang, sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return ''
  if (sec < 60) return `${Math.ceil(sec)} ${t(lang, 'unit.sec')}`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} ${t(lang, 'unit.min')}`
  return `${Math.floor(min / 60)} ${t(lang, 'unit.hour')} ${min % 60} ${t(lang, 'unit.min')}`
}

export const isLive = (s: DownloadTask['status']): boolean => s === 'active' || s === 'queued'
export const isFinished = (s: DownloadTask['status']): boolean => s === 'done' || s === 'cancelled'

export function siteOf(task: Pick<DownloadTask, 'pageUrl' | 'url'>): string {
  try {
    return new URL(task.pageUrl || task.url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export const fileName = (task: Pick<DownloadTask, 'outputPath' | 'title'>): string =>
  task.outputPath.split(/[\\/]/).pop() || task.title

/** Yuklash vazifalari + dvigatel holati (jonli). */
export function useDownloads(): { tasks: DownloadTask[]; engine: EngineInfo | null } {
  const [tasks, setTasks] = useState<DownloadTask[]>([])
  const [engine, setEngine] = useState<EngineInfo | null>(null)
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
      api.onDownloadsCleared(() => void api.downloadList().then((l) => alive && setTasks(l)))
    ]
    return () => {
      alive = false
      offs.forEach((o) => o())
    }
  }, [])
  return { tasks, engine }
}

/** ffmpeg bloklangan/buzilgan bo'lsa doimiy banner. */
export function EngineBanner({ engine, tr }: { engine: EngineInfo | null; tr: (k: I18nKey) => string }): React.JSX.Element | null {
  if (engine?.remuxEngine !== 'js') return null
  return (
    <div className="dl-banner warn" role="status" title={engine.detail ?? undefined}>
      {tr('engine.banner')}
    </div>
  )
}

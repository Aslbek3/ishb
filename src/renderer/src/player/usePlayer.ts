import { useCallback, useEffect, useRef, useState } from 'react'
import type { I18nKey } from '@shared/i18n'
import {
  DEFAULT_PLAYER_PREFS,
  clamp,
  cueTextAt,
  fmtTime,
  isSubName,
  keyAction,
  neighborIndex,
  parseVtt,
  resumePosition,
  seekByDigit,
  stepRate,
  type Cue,
  type MediaInfo,
  type PlayerAction,
  type PlayerPrefs,
  type PlaylistItem
} from '@shared/player'
import { useIdle, useVideoState, type VideoSnap } from './hooks'
import { mediaErrorKey } from './messages'

export type Phase = 'idle' | 'loading' | 'preparing' | 'ready' | 'external' | 'error'
type Mode = 'direct' | 'copy' | 'transcode'

export interface Current {
  key: string
  name: string
  kind: 'history' | 'file'
}

const mediaUrl = (key: string): string => `oqim-media://file/${encodeURIComponent(key)}`
const api = (): typeof window.oqim.player => window.oqim.player

export interface PlayerController {
  videoRef: React.RefObject<HTMLVideoElement | null>
  video: VideoSnap
  phase: Phase
  src: string | null
  cur: Current | null
  errKey: I18nKey | null
  prep: number
  prefs: PlayerPrefs
  playlist: PlaylistItem[]
  subs: { name: string; cues: Cue[] } | null
  subsOn: boolean
  caption: string
  fs: boolean
  toast: string | null
  idle: boolean
  menuOpen: boolean
  dragging: boolean
  listOpen: boolean
  setListOpen: (v: boolean) => void
  setMenuOpen: (v: boolean) => void
  setDragging: (v: boolean) => void
  poke: () => void
  load: (key: string) => void
  openFile: () => void
  dropFile: (file: File) => void
  perform: (a: PlayerAction) => void
  setRate: (r: number) => void
  setVolume: (v: number) => void
  seekTo: (sec: number) => void
  pickSubs: () => void
  saveFrame: (ask: boolean) => void
  pip: () => void
  toggleAutoNext: () => void
  cancelPrepare: () => void
  external: () => void
  folder: () => void
  onVideoMeta: () => void
  onVideoError: () => void
  onVideoEnded: () => void
  onVideoClick: () => void
  say: (text: string) => void
}

export function usePlayer(initialId: string, tr: (k: I18nKey) => string): PlayerController {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [src, setSrc] = useState<string | null>(null)
  const [cur, setCur] = useState<Current | null>(null)
  const [errKey, setErrKey] = useState<I18nKey | null>(null)
  const [prep, setPrep] = useState(-1)
  const [prefs, setPrefs] = useState<PlayerPrefs>(DEFAULT_PLAYER_PREFS)
  const [playlist, setPlaylist] = useState<PlaylistItem[]>([])
  const [subs, setSubs] = useState<{ name: string; cues: Cue[] } | null>(null)
  const [subsOn, setSubsOn] = useState(true)
  const [fs, setFs] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [listOpen, setListOpen] = useState(true)
  const { idle, poke } = useIdle(3000)
  const video = useVideoState(videoRef, src)

  const loadId = useRef(0)
  const info = useRef<MediaInfo | null>(null)
  const mode = useRef<Mode>('direct')
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const curRef = useRef<Current | null>(null)
  curRef.current = cur
  const playlistRef = useRef(playlist)
  playlistRef.current = playlist
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fsRef = useRef(false)
  fsRef.current = fs

  const say = useCallback((text: string) => {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 1600)
  }, [])

  const savePos = useCallback((ended = false) => {
    const v = videoRef.current
    const c = curRef.current
    if (!v || !c || !Number.isFinite(v.duration) || v.duration <= 0) return
    api().posSet(c.key, ended ? 0 : v.currentTime, v.duration)
  }, [])

  const updatePrefs = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs((p) => ({ ...p, ...patch }))
    api().prefsSet(patch)
  }, [])

  // sozlamalar va ro'yxat
  useEffect(() => {
    void api().prefsGet().then(setPrefs)
    void api().playlist().then(setPlaylist)
    const offPrep = api().onPrep((p) => setPrep(p.pct))
    const offFs = api().onFullscreenExit(() => setFs(false))
    return () => {
      offPrep()
      offFs()
    }
  }, [])

  // sozlamalarni <video>ga qo'llash
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = prefs.volume
    v.muted = prefs.muted
    v.defaultPlaybackRate = prefs.rate
    v.playbackRate = prefs.rate
  }, [prefs, src])

  const startPrepare = useCallback(async (m: 'copy' | 'transcode', id: number, key: string) => {
    mode.current = m
    setPhase('preparing')
    setPrep(-1)
    setSrc(null)
    const r = await api().prepare(key, m)
    if (id !== loadId.current) return
    if (r.ok) {
      setSrc(mediaUrl(r.key))
      setPhase('ready')
    } else if (r.reason === 'CANCELLED') {
      setPhase('error')
      setErrKey('player.err.aborted')
    } else if (r.reason === 'NO_FFMPEG') setPhase('external')
    else if (m === 'copy' && r.reason === 'FAILED') void startPrepare('transcode', id, key)
    else {
      setPhase('error')
      setErrKey(r.reason === 'NO_ENCODER' ? 'player.err.noEncoder' : r.reason === 'NOT_FOUND' ? 'player.notFound' : 'player.err.prepare')
    }
  }, [])

  const load = useCallback(
    (key: string) => {
      savePos()
      const id = ++loadId.current
      api().cancelPrepare()
      setPhase('loading')
      setSrc(null)
      setErrKey(null)
      setSubs(null)
      void (async () => {
        const i = await api().info(key)
        if (id !== loadId.current) return
        if (!i) {
          info.current = null
          setCur(null)
          setPhase('error')
          setErrKey('player.notFound')
          return
        }
        info.current = i
        setCur({ key: i.key, name: i.name, kind: i.kind })
        void api()
          .subsAuto(key)
          .then((r) => {
            if (id !== loadId.current || !r) return
            setSubs({ name: r.name, cues: parseVtt(r.vtt) })
            setSubsOn(true)
          })
        if (i.native) {
          mode.current = 'direct'
          setSrc(mediaUrl(key))
          setPhase('ready')
        } else if (i.ffmpeg) void startPrepare('copy', id, key)
        else setPhase('external')
      })()
    },
    [savePos, startPrepare]
  )

  useEffect(() => {
    if (initialId) load(initialId)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadId.current++
      api().cancelPrepare()
    }
    // faqat birinchi ochilishda
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // joyni vaqti-vaqti bilan saqlash
  useEffect(() => {
    const t = setInterval(() => {
      if (videoRef.current && !videoRef.current.paused) savePos()
    }, 5000)
    const onHide = (): void => savePos()
    window.addEventListener('beforeunload', onHide)
    return () => {
      clearInterval(t)
      window.removeEventListener('beforeunload', onHide)
    }
  }, [savePos])
  useEffect(() => {
    if (video.paused && video.time > 0) savePos()
  }, [video.paused, video.time, savePos])

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    v.currentTime = clamp(sec, 0, v.duration)
  }, [])

  const setVolume = useCallback(
    (x: number) => {
      const v = clamp(x, 0, 1)
      updatePrefs({ volume: v, muted: v === 0 })
    },
    [updatePrefs]
  )
  const setRate = useCallback(
    (r: number) => {
      updatePrefs({ rate: r })
      say(`${r}x`)
    },
    [updatePrefs, say]
  )

  const goto = useCallback(
    (dir: 1 | -1) => {
      const list = playlistRef.current
      const n = neighborIndex(list.length, list.findIndex((p) => p.id === curRef.current?.key), dir)
      if (n >= 0) load(list[n].id)
    },
    [load]
  )

  const setFullscreen = useCallback((on: boolean) => {
    setFs(on)
    api().setFullscreen(on)
  }, [])

  const pip = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    const p = document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()
    p.catch(() => say(tr('player.err.generic')))
  }, [say, tr])

  const perform = useCallback(
    (a: PlayerAction) => {
      const v = videoRef.current
      switch (a.type) {
        case 'toggle':
          if (v) void (v.paused ? v.play() : Promise.resolve(v.pause())).catch(() => {})
          break
        case 'seek':
          if (v) {
            seekTo(v.currentTime + a.delta)
            say(`${a.delta > 0 ? '+' : '−'}${Math.abs(a.delta)} s`)
          }
          break
        case 'volume': {
          const nv = clamp((prefsRef.current.muted ? 0 : prefsRef.current.volume) + a.delta, 0, 1)
          setVolume(nv)
          say(`${Math.round(nv * 100)}%`)
          break
        }
        case 'mute':
          updatePrefs({ muted: !prefsRef.current.muted })
          break
        case 'fullscreen':
          setFullscreen(!fsRef.current)
          break
        case 'exitFullscreen':
          if (fsRef.current) setFullscreen(false)
          break
        case 'rate':
          setRate(stepRate(prefsRef.current.rate, a.dir))
          break
        case 'jump':
          if (v) {
            seekTo(seekByDigit(a.digit, v.duration))
            say(fmtTime(v.currentTime))
          }
          break
        case 'captions':
          setSubs((s) => {
            if (!s) say(tr('player.captionsNone'))
            return s
          })
          setSubsOn((x) => !x)
          break
        case 'next':
          goto(1)
          break
        case 'prev':
          goto(-1)
          break
      }
      poke()
    },
    [seekTo, say, setVolume, updatePrefs, setFullscreen, setRate, goto, poke, tr]
  )

  // klaviatura (faqat shu sahifa ichida; Ctrl/Alt/Meta kombinatsiyalariga tegmaydi)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      const a = keyAction(e)
      if (!a) return
      e.preventDefault()
      perform(a)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [perform])

  // sahifadan chiqilganda to'liq ekran qolib ketmasin
  useEffect(
    () => () => {
      if (fsRef.current) api().setFullscreen(false)
    },
    []
  )

  const openFile = useCallback(() => {
    void api()
      .pick()
      .then((r) => r && load(r.key))
  }, [load])

  const dropFile = useCallback(
    (file: File) => {
      const path = api().pathFor(file)
      if (!path) return say(tr('player.err.badFile'))
      if (isSubName(file.name)) return say(tr('player.err.badFile'))
      void api()
        .grant(path)
        .then((r) => (r ? load(r.key) : say(tr('player.err.badFile'))))
    },
    [load, say, tr]
  )

  const pickSubs = useCallback(() => {
    void api()
      .subsPick()
      .then((r) => {
        if (!r) return
        const cues = parseVtt(r.vtt)
        if (cues.length === 0) return say(tr('player.captionsFail'))
        setSubs({ name: r.name, cues })
        setSubsOn(true)
        say(r.name)
      })
  }, [say, tr])

  const saveFrame = useCallback(
    (ask: boolean) => {
      const v = videoRef.current
      if (!v || !v.videoWidth) return say(tr('player.frameFail'))
      try {
        const c = document.createElement('canvas')
        c.width = v.videoWidth
        c.height = v.videoHeight
        c.getContext('2d')?.drawImage(v, 0, 0)
        const url = c.toDataURL('image/png')
        void api()
          .saveFrame(url, `${curRef.current?.name ?? 'kadr'}`, ask)
          .then((p) => p && say(`${tr('player.frameSaved')}: ${p.split(/[\\/]/).pop()}`))
      } catch {
        say(tr('player.frameFail'))
      }
    },
    [say, tr]
  )

  const onVideoMeta = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = prefsRef.current.volume
    v.muted = prefsRef.current.muted
    v.playbackRate = prefsRef.current.rate
    const at = resumePosition(info.current?.resume, v.duration)
    if (at > 0 && v.currentTime < 1) {
      v.currentTime = at
      say(`${tr('player.resumed')}: ${fmtTime(at)}`)
    }
    void v.play().catch(() => {})
  }, [say, tr])

  const onVideoError = useCallback(() => {
    const v = videoRef.current
    const code = v?.error?.code
    const i = info.current
    if ((code === 3 || code === 4) && i?.ffmpeg && mode.current !== 'transcode' && curRef.current) {
      void startPrepare('transcode', loadId.current, curRef.current.key)
      return
    }
    setPhase('error')
    setErrKey(mediaErrorKey(code))
  }, [startPrepare])

  const onVideoEnded = useCallback(() => {
    savePos(true)
    if (prefsRef.current.autoNext) goto(1)
  }, [savePos, goto])

  const onVideoClick = useCallback(() => {
    if (clickTimer.current) {
      clearTimeout(clickTimer.current)
      clickTimer.current = null
      perform({ type: 'fullscreen' })
      return
    }
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null
      perform({ type: 'toggle' })
    }, 250)
  }, [perform])

  const caption = subs && subsOn ? cueTextAt(subs.cues, video.time) : ''

  return {
    videoRef,
    video,
    phase,
    src,
    cur,
    errKey,
    prep,
    prefs,
    playlist,
    subs,
    subsOn,
    caption,
    fs,
    toast,
    idle,
    menuOpen,
    dragging,
    listOpen,
    setListOpen,
    setMenuOpen,
    setDragging,
    poke,
    load,
    openFile,
    dropFile,
    perform,
    setRate,
    setVolume,
    seekTo,
    pickSubs,
    saveFrame,
    pip,
    toggleAutoNext: () => {
      const on = !prefsRef.current.autoNext
      updatePrefs({ autoNext: on })
      say(tr(on ? 'player.autoNextOn' : 'player.autoNextOff'))
    },
    cancelPrepare: () => api().cancelPrepare(),
    external: () => cur && void api().external(cur.key),
    folder: () => cur && void api().folder(cur.key),
    onVideoMeta,
    onVideoError,
    onVideoEnded,
    onVideoClick,
    say
  }
}

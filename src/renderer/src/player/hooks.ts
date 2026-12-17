import { useEffect, useRef, useState, type RefObject } from 'react'

export interface VideoSnap {
  time: number
  duration: number
  /** Joriy joydan keyingi buferlangan chegara (soniya) */
  buffered: number
  paused: boolean
  waiting: boolean
  ended: boolean
  width: number
  height: number
}

const INIT: VideoSnap = { time: 0, duration: 0, buffered: 0, paused: true, waiting: true, ended: false, width: 0, height: 0 }

/** <video> holatini React holatiga ko'chiradi. `src` o'zgarganda qayta ulanadi. */
export function useVideoState(ref: RefObject<HTMLVideoElement | null>, src: string | null): VideoSnap {
  const [s, setS] = useState<VideoSnap>(INIT)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    const read = (extra?: Partial<VideoSnap>): void => {
      let buf = 0
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= buf) buf = v.buffered.end(i)
      }
      setS((p) => ({
        ...p,
        time: v.currentTime,
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        buffered: buf,
        paused: v.paused,
        ended: v.ended,
        width: v.videoWidth,
        height: v.videoHeight,
        ...extra
      }))
    }
    const on = (name: string, extra?: Partial<VideoSnap>): (() => void) => {
      const h = (): void => read(extra)
      v.addEventListener(name, h)
      return () => v.removeEventListener(name, h)
    }
    setS(INIT)
    const offs = [
      on('timeupdate'),
      on('progress'),
      on('durationchange'),
      on('loadedmetadata'),
      on('play'),
      on('pause'),
      on('seeking'),
      on('seeked'),
      on('ended'),
      on('ratechange'),
      on('waiting', { waiting: true }),
      on('loadstart', { waiting: true }),
      on('canplay', { waiting: false }),
      on('playing', { waiting: false })
    ]
    return () => offs.forEach((f) => f())
  }, [ref, src])
  return s
}

/** Harakatsizlik: `ms` davomida sichqoncha/klaviatura bo'lmasa true. */
export function useIdle(ms: number): { idle: boolean; poke: () => void } {
  const [idle, setIdle] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const poke = useRef((): void => {})
  useEffect(() => {
    const arm = (): void => {
      setIdle(false)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setIdle(true), ms)
    }
    poke.current = arm
    arm()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [ms])
  return { idle, poke: () => poke.current() }
}

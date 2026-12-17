// Pleyer uchun vaqtincha mp4 tayyorlash (ffmpeg). Electron'ga bog'liq emas — testlanadi.
import { spawn } from 'node:child_process'

export type RemuxMode = 'copy' | 'transcode'

const ENCODER_ORDER = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf']

/** `ffmpeg -encoders` chiqishidan H.264 kodlovchisini tanlaydi (LGPL build'da libx264 bo'lmaydi). */
export function pickH264Encoder(encodersOutput: string): string | null {
  const have = new Set<string>()
  for (const line of encodersOutput.split(/\r?\n/)) {
    const m = /^\s*V[\w.]{5}\s+(\S+)/.exec(line)
    if (m) have.add(m[1])
  }
  return ENCODER_ORDER.find((e) => have.has(e)) ?? null
}

export function buildRemuxArgs(input: string, output: string, mode: RemuxMode, encoder: string | null): string[] {
  const a = ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn']
  if (mode === 'copy') a.push('-c:v', 'copy')
  else if (encoder === 'libx264') a.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p')
  else a.push('-c:v', encoder ?? 'libx264', '-b:v', '5M', '-pix_fmt', 'yuv420p')
  a.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', '-progress', 'pipe:1', '-nostats', output)
  return a
}

/** "Duration: 00:01:02.50" -> soniya */
export function parseDuration(text: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}

/** `-progress` satridan (out_time_us=..., out_time_ms=...) soniya */
export function parseOutTime(line: string): number | null {
  const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim())
  return m ? Number(m[1]) / 1_000_000 : null
}

export interface RemuxJob {
  done: Promise<{ ok: boolean; cancelled: boolean }>
  kill(): void
}

export function runRemux(ffmpeg: string, args: string[], onProgress: (pct: number) => void): RemuxJob {
  const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let total: number | null = null
  let cancelled = false
  let err = ''
  child.stderr.on('data', (d: Buffer) => {
    if (total === null && err.length < 20000) {
      err += d.toString()
      total = parseDuration(err)
    }
  })
  let buf = ''
  child.stdout.on('data', (d: Buffer) => {
    buf += d.toString()
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    for (const l of lines) {
      const s = parseOutTime(l)
      if (s !== null) onProgress(total && total > 0 ? Math.min(1, s / total) : -1)
    }
  })
  const done = new Promise<{ ok: boolean; cancelled: boolean }>((resolve) => {
    child.on('error', () => resolve({ ok: false, cancelled }))
    child.on('close', (code) => resolve({ ok: code === 0 && !cancelled, cancelled }))
  })
  return {
    done,
    kill: () => {
      cancelled = true
      child.kill('SIGKILL')
    }
  }
}

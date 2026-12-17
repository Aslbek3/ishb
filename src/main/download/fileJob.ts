import { ErrorCode, OqimError } from '../../shared/errors'
import type { DownloadTask } from '../../shared/download'
import { downloadRanged, type RangedOptions } from './ranged'
import { ensureFreeSpace } from './finalize'
import type { ProgressInfo } from './types'
import { dirname } from 'node:path'

export interface FileJobOptions {
  task: DownloadTask
  /** Tayyor `.part` fayl yo'li */
  partPath: string
  signal: AbortSignal
  onProgress: (p: ProgressInfo) => void
  /** 401/403 bo'lsa sahifadan yangi kontekst (URL + sarlavhalar) ushlashga urinadi. */
  /** Umumiy tezlik cheklovi (`speedLimitKBps`) */
  limiter?: RangedOptions['limiter']
  /** Sayt cheklov qo'yganda kutish holati (429/503/403) */
  onThrottle?: RangedOptions['onThrottle']
  onConnections?: RangedOptions['onConnections']
  refreshContext?: (task: DownloadTask) => Promise<{ url: string; headers: Record<string, string> } | null>
}

const MAX_REFRESH = 2

/**
 * Faylni 16 ta parallel Range ulanish bilan `.part` ga yozadi. Uzilgan bo'laklar sidecar
 * (`.part.json`) orqali davom ettiriladi. 401/403 → yangi kontekstga 2 martagacha urinish → HTTP_401/HTTP_403.
 */
export async function runFileJob(o: FileJobOptions): Promise<void> {
  const { task } = o
  let refreshed = 0
  for (;;) {
    try {
      await downloadRanged({
        url: task.url,
        headers: task.headers,
        dest: o.partPath,
        signal: o.signal,
        onProgress: o.onProgress,
        limiter: o.limiter,
        onThrottle: o.onThrottle,
        onConnections: o.onConnections,
        // remux paytida vaqtincha ikkinchi nusxa kerak bo'ladi
        onProbe: async (total) => {
          if (total) await ensureFreeSpace(dirname(o.partPath), total * 2)
        }
      })
      return
    } catch (e) {
      const expired = e instanceof OqimError && (e.code === ErrorCode.TOKEN_EXPIRED || e.code === ErrorCode.HTTP_401 || e.code === ErrorCode.HTTP_403)
      if (!expired || refreshed >= MAX_REFRESH || !o.refreshContext || o.signal.aborted) throw e
      refreshed++
      const ctx = await o.refreshContext(task)
      if (!ctx) throw e
      task.url = ctx.url
      task.headers = ctx.headers
    }
  }
}

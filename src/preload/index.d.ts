import type { OqimApi } from '../shared/types'

declare global {
  interface Window {
    oqim: OqimApi
  }
}

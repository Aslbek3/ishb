import type { Lang } from './i18n'
import type { ErrorCode } from './errors'

export interface Settings {
  lang: Lang
  downloadDir: string | null
}

export const DEFAULT_SETTINGS: Settings = { lang: 'uz', downloadDir: null }

export interface HistoryItem {
  id: string
  title: string
  url: string
  filePath: string | null
  createdAt: number
  status: 'done' | 'failed' | 'cancelled'
  error?: ErrorCode
}

export interface Bookmark {
  id: string
  title: string
  url: string
}

export interface TabInfo {
  id: number
  title: string
  url: string
  favicon: string | null
  loading: boolean
}

export interface ShellState {
  tabs: TabInfo[]
  activeId: number
  canGoBack: boolean
  canGoForward: boolean
  bookmarks: Bookmark[]
  lang: Lang
}

export type TranslateLang = 'uz' | 'ru' | 'en'

/** Preload orqali toolbar renderer'iga ochiladigan API shartnomasi. */
export interface OqimApi {
  getState(): Promise<ShellState>
  onState(cb: (s: ShellState) => void): () => void
  navigate(input: string): void
  back(): void
  forward(): void
  reload(): void
  newTab(): void
  closeTab(id: number): void
  switchTab(id: number): void
  translate(lang: TranslateLang): void
  toggleBookmark(): void
  removeBookmark(id: string): void
  openBookmark(url: string): void
  setBookmarksBar(open: boolean): void
}

export const TABS_HEIGHT = 36
export const TOOLBAR_HEIGHT = 44
export const BOOKMARKS_HEIGHT = 32

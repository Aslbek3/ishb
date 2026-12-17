import type { Lang } from './i18n'
import type { QualityOffer, QualityRefresh, QualityRefreshResult, QualityStart } from './capture'
import type { YtdlpModalState, YtdlpStart } from './ytdlp'
import type { ErrorCode } from './errors'

export interface Settings {
  lang: Lang
  downloadDir: string | null
  /** Fayl nomi shabloni: {sayt} {sarlavha} {sana} */
  fileTemplate: string
  /** auto — probe natijasiga qarab; js — ffmpeg umuman chaqirilmaydi; ffmpeg — majburan ffmpeg */
  engineMode: EngineMode
  /** Birinchi ochilish eslatmasi ko'rsatilib, tasdiqlangan */
  firstRunAck: boolean
  /** Reklama va tracker bloklash (standart: yoqilgan) */
  adblock?: boolean
}

export const DEFAULT_SETTINGS: Settings = { lang: 'uz', downloadDir: null, fileTemplate: '{sarlavha}', engineMode: 'auto', firstRunAck: false }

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

import type {
  BinaryProgressEvent,
  DownloadAddRequest,
  DownloadProgressEvent,
  DownloadTask,
  EngineInfo,
  EngineMode
} from './download'

/** 'orig' — asl holatini tiklash */
export type TranslateLang = 'uz' | 'ru' | 'en' | 'orig'

/** Ko'rish tarixi yozuvi (yuklash tarixidan alohida) */
export interface BrowseEntry {
  id: string
  url: string
  title: string
  visitedAt: number
}

/** Preload orqali toolbar renderer'iga ochiladigan API shartnomasi. */
export type InternalPage = 'downloads' | 'history' | 'settings' | 'player'

/** Modal ko'rinish (sifat oynasi / birinchi ochilish) uchun xabar. */
export type ModalMessage =
  | { kind: 'quality'; offer: QualityOffer }
  | { kind: 'firstrun' }
  | { kind: 'ytdlp'; state: YtdlpModalState }

export interface SettingsView extends Settings {
  /** Haqiqatda ishlatiladigan yuklash papkasi */
  effectiveDir: string
  /** Papka mavjud bo'lmagani uchun standartga qaytilgan bo'lsa — eski yo'l */
  dirWarning: string | null
}

export interface BinInfo {
  ytdlp: { present: boolean; version: string | null }
  engine: EngineInfo | null
}

export type PopupMenuKind = 'translate'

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
  /** Faol tabni bosh sahifaga (Google) olib boradi */
  goHome(): void
  browseHistoryGet(): Promise<BrowseEntry[]>
  browseHistoryRemove(id: string): Promise<void>
  browseHistoryClear(): Promise<void>
  toggleBookmark(): void
  removeBookmark(id: string): void
  openBookmark(url: string): void
  setBookmarksBar(open: boolean): void
  openInternal(page: InternalPage, id?: string): void
  onModal(cb: (m: ModalMessage) => void): () => void
  modalPending(): Promise<ModalMessage | null>
  onSettingsWarning(cb: (oldDir: string) => void): () => void
  modalClose(): void
  qualityStart(req: QualityStart): Promise<DownloadTask | null>
  /** Havola muddati tugaganda playlistni main'da qayta yuklab, sifatlar ro'yxatini yangilaydi */
  refreshQuality(req: QualityRefresh): Promise<QualityRefreshResult>
  /** Joriy sahifani to'liq manzil bilan yt-dlp'ga berish (format oynasini ochadi) */
  ytdlpOpen(): void
  ytdlpStart(req: YtdlpStart): Promise<DownloadTask | null>
  /** LOGIN_REQUIRED: saytni yangi tabda ochadi va oynani yopadi */
  ytdlpOpenSite(): void
  getSettings(): Promise<SettingsView>
  saveSettings(patch: Partial<Pick<Settings, 'fileTemplate'>>): Promise<SettingsView>
  chooseDownloadDir(): Promise<SettingsView>
  resetDownloadDir(): Promise<SettingsView>
  showFirstRun(): void
  ackFirstRun(): void
  binInfo(): Promise<BinInfo>
  historyGet(): Promise<HistoryItem[]>
  openFolder(id: string): Promise<boolean>
  openExternal(id: string): Promise<boolean>
  engineInfo(): Promise<EngineInfo | null>
  engineRecheck(): Promise<EngineInfo | null>
  setEngineMode(mode: EngineMode): Promise<EngineMode>
  getEngineMode(): Promise<EngineMode>
  getAdblock(): Promise<boolean>
  setAdblock(on: boolean): Promise<boolean>
  onEngine(cb: (e: EngineInfo | null) => void): () => void
  downloadAdd(req: DownloadAddRequest): Promise<DownloadTask>
  downloadList(): Promise<DownloadTask[]>
  downloadPause(id: string): Promise<void>
  downloadResume(id: string): Promise<void>
  downloadCancel(id: string): Promise<void>
  /** Tugagan/xato vazifalarni ro'yxatdan olib tashlaydi; olib tashlanganlar soni */
  downloadClear(): Promise<number>
  onDownloadsCleared(cb: () => void): () => void
  /** Toolbar tugmasi ostida tizim menyusi (x, y — chrome oynasidagi koordinata) */
  popupMenu(kind: PopupMenuKind, x: number, y: number): void
  onDownloadProgress(cb: (e: DownloadProgressEvent) => void): () => void
  onBinaries(cb: (e: BinaryProgressEvent) => void): () => void
}

export const TABS_HEIGHT = 40
export const TOOLBAR_HEIGHT = 52
export const BOOKMARKS_HEIGHT = 36

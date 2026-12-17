import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import DownloadsPage from './pages/DownloadsPage'
import HistoryPage from './pages/HistoryPage'
import SettingsPage from './pages/SettingsPage'
import PlayerPage from './pages/PlayerPage'
import ModalPage from './pages/ModalPage'
import IndicatorPage from './pages/IndicatorPage'
import SuggestPage from './pages/SuggestPage'
import './styles.css'
import './pages-extra.css'

const page = new URLSearchParams(location.search).get('page') ?? 'chrome'
document.documentElement.dataset.page = page

const PAGES: Record<string, () => React.JSX.Element> = {
  downloads: DownloadsPage,
  history: HistoryPage,
  settings: SettingsPage,
  player: PlayerPage,
  modal: ModalPage,
  indicator: IndicatorPage,
  suggest: SuggestPage
}
const Page = PAGES[page] ?? App

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Page />
  </StrictMode>
)

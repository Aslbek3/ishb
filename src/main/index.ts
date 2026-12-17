import { app, BaseWindow, protocol } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { createShell } from './shell'
import { buildChromeUserAgent } from './ua'

// Ichki pleyer uchun maxsus sxema (faqat tarixdagi fayllar; Range/oqim qo'llab-quvvatlanadi)
protocol.registerSchemesAsPrivileged([
  { scheme: 'oqim-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
])

app.setName('Oqim')
app.userAgentFallback = buildChromeUserAgent()

void app.whenReady().then(() => {
  electronApp.setAppUserModelId('uz.oqim.app')
  app.on('browser-window-created', (_e, w) => optimizer.watchWindowShortcuts(w))
  createShell()

  app.on('activate', () => {
    if (BaseWindow.getAllWindows().length === 0) createShell()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

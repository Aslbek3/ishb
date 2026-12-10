import { app, BaseWindow } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { createShell } from './shell'
import { buildChromeUserAgent } from './ua'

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

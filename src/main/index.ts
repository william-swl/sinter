import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { IpcEvent, WINDOW_BACKGROUND, type IpcEventName, type IpcEventPayloads } from '../shared/ipc'
import { createIpcHandlers, registerIpcHandlers } from './ipc'
import { AppServices } from './services'

// Tests and e2e runs point userData at a throwaway folder so they never touch the real recent list.
const userDataOverride = process.env['SINTER_USER_DATA_DIR']
if (userDataOverride) app.setPath('userData', userDataOverride)

let mainWindow: BrowserWindow | null = null

function send<E extends IpcEventName>(event: E, payload: IpcEventPayloads[E]): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(event, payload)
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 13 },
    backgroundColor: WINDOW_BACKGROUND[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  // External links open in the system browser; the built-in browser arrives in 1C.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))

  return win
}

const services = new AppServices({
  userDataDir: app.getPath('userData'),
  async pickFolder(kind) {
    const options: Electron.OpenDialogOptions = {
      title: kind === 'create' ? 'New Workspace' : 'Open Folder',
      buttonLabel: kind === 'create' ? 'Create Workspace' : 'Open',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
  showError: (title, message) => dialog.showErrorBox(title, message),
  emitWorkspace: (view) => send(IpcEvent.workspaceChanged, view),
  emitProviders: (status) => send(IpcEvent.providersChanged, status),
  emitTrace: (traceId) => send(IpcEvent.traceChanged, traceId)
})

void app.whenReady().then(async () => {
  registerIpcHandlers(
    ipcMain,
    createIpcHandlers({
      version: app.getVersion(),
      platform: process.platform,
      nativeTheme,
      setWindowBackground: (color) => BrowserWindow.getAllWindows().forEach((w) => w.setBackgroundColor(color)),
      services
    })
  )

  await services.manager.reopenLast()
  mainWindow = createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
})

let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  // Release the workspace lock and flush logs before exiting.
  event.preventDefault()
  quitting = true
  void services.close().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

import { readWindow, trackWindow } from './window-state'
import { BrowserOrchestrator } from './browser/orchestrator'
import { readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage, screen, shell } from 'electron'
import { IpcEvent, WINDOW_BACKGROUND, type IpcEventName, type IpcEventPayloads } from '../shared/ipc'
import { createIpcHandlers, registerIpcHandlers } from './ipc'
import { CLOSE_TAB_EVENT, menuTemplate } from './menu'
import { isAppNavigation, rendererFileUrl } from './navigation'
import { AppServices } from './services'
import { detectClis } from './providers/cli-detect'
import { CODE_EXT } from './ingest/detect'

// Tests and e2e runs point userData at a throwaway folder so they never touch the real recent list.
const userDataOverride = process.env['SINTER_USER_DATA_DIR']
if (userDataOverride) app.setPath('userData', userDataOverride)
const background = process.env['SINTER_BACKGROUND'] === '1'
if (background && process.platform === 'darwin') app.dock?.hide()

let mainWindow: BrowserWindow | null = null
let dirty = false
let pendingExit: 'quit' | 'close' | null = null
function deferExit(event: Electron.Event, action: 'quit' | 'close') {
  if (!dirty || !mainWindow || mainWindow.webContents.isDestroyed()) return false
  event.preventDefault()
  if (!pendingExit) {
    pendingExit = action
    mainWindow.webContents.send('desktop:confirm-exit')
  } else if (action === 'quit') pendingExit = 'quit' // ⌘Q during a close prompt: discarding must quit, not leave the app running
  return true
}
ipcMain.on('desktop:dirty', (e, value: unknown) => {
  if (e.sender === mainWindow?.webContents && e.senderFrame === e.sender.mainFrame) dirty = value === true
})
ipcMain.on('desktop:exit-decision', (e, ok: unknown) => {
  if (e.sender !== mainWindow?.webContents || e.senderFrame !== e.sender.mainFrame || !pendingExit) return
  const action = pendingExit
  pendingExit = null
  // The page already asked about unsaved work (saved or discarded); its `dirty` flag may lag behind that answer.
  if (ok !== true) return
  // Cleared now, not when the page next reports: otherwise the quit below is intercepted again and asks a second time.
  dirty = false
  if (action === 'quit') app.quit()
  else mainWindow.close()
})

function send<E extends IpcEventName>(event: E, payload: IpcEventPayloads[E]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send(event, payload)
}

function createWindow(): BrowserWindow {
  const file = join(app.getPath('userData'), 'window-state.json')
  const bounds = readWindow(file, rect => screen.getDisplayMatching(rect).workArea)
  const win = new BrowserWindow({
    ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : { width: 1440, height: 900, center: true }),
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

  trackWindow(win, file)
  win.on('enter-full-screen', () => send(IpcEvent.fullscreen, true))
  win.on('leave-full-screen', () => send(IpcEvent.fullscreen, false))
  win.once('ready-to-show', () => {
    if (bounds?.maximized) win.maximize()
    if (!background) win.show()
  })
  win.on('close', (e) => {
    deferExit(e, 'close')
  })
  win.on('closed', () => {
    dirty = false
    pendingExit = null
    browser.closeAll()
    if (mainWindow === win) mainWindow = null
  })

  // Workbench links are separate from navigation inside guest tabs.
  // A page that crashed can no longer answer the unsaved-work question or report its drafts: nothing is left to protect, so quitting is allowed.
  win.webContents.on('render-process-gone', () => {
    dirty = false
    pendingExit = null
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const indexFile = join(__dirname, '../renderer/index.html')
  const appUrl = !app.isPackaged && devUrl ? devUrl : rendererFileUrl(indexFile)
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppNavigation(url, appUrl)) event.preventDefault()
  })
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(indexFile)

  return win
}

let browser: BrowserOrchestrator
const services = new AppServices({
  detectClis: (env) => detectClis(env, { log: (m) => console.warn(m) }),
  guestOpen: (ws) => browser.opened(ws),
  guestClose: () => browser.closeAll(),
  browser: (input) => browser.handle(input),
  search: (queries, signal) => browser.search(queries, signal),
  userDataDir: app.getPath('userData'),
  cipher: safeStorage,
  ...(userDataOverride ? { providersPath: join(userDataOverride, 'providers.yaml') } : {}),
  async config(path) {
    await shell.openPath(path)
  },
  async saveBrief(body) {
    const options: Electron.SaveDialogOptions = {
      defaultPath: join(app.getPath('downloads'), 'Sinter-Brief-' + Date.now() + '.md'),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, body, 'utf8')
    return result.filePath
  },
  async saveReport(body) {
    const options: Electron.SaveDialogOptions = {
      defaultPath: join(app.getPath('downloads'), 'Sinter-' + Date.now() + '.md'),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, body, 'utf8')
    return result.filePath
  },
  async pickFolder(kind) {
    const options: Electron.OpenDialogOptions = {
      title: kind === 'create' ? (menuZh ? '新建工作区' : 'New Workspace') : menuZh ? '打开文件夹' : 'Open Folder',
      buttonLabel: kind === 'create' ? (menuZh ? '创建工作区' : 'Create Workspace') : menuZh ? '打开' : 'Open',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
  trashItem: (absPath) => shell.trashItem(absPath),
  emitWorkspace: (view) => send(IpcEvent.workspaceChanged, view),
  emitProviders: (status) => send(IpcEvent.providersChanged, status),
  emitTrace: (traceId) => send(IpcEvent.traceChanged, traceId),
  emit: (event, payload) => send(event, payload),
  async pickFiles() {
    const options: Electron.OpenDialogOptions = {
      title: menuZh ? '摄入到 raw/' : 'Ingest into raw/',
      buttonLabel: menuZh ? '摄入' : 'Ingest',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: menuZh ? '文档' : 'Documents',
          extensions: ['pdf', 'docx', 'xlsx', 'pptx', 'html', 'htm', 'md', 'txt', ...[...CODE_EXT].map((e) => e.slice(1))]
        }
      ]
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  }
})

let menuZh = false
let canCloseTab = false
const languageFile = () => join(app.getPath('userData'), 'language.json')
function installMenu(zh: boolean) {
  menuZh = zh
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate({ zh, canCloseTab, command: command => send(IpcEvent.menuCommand, command), isMac: process.platform === 'darwin', name: app.name, dev: !app.isPackaged, closeTab: () => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(CLOSE_TAB_EVENT)
      } })
    )
  )
}

ipcMain.on('desktop:can-close-tab', (e, value: unknown) => {
  if (e.sender !== mainWindow?.webContents || e.senderFrame !== e.sender.mainFrame || (value === true) === canCloseTab) return
  canCloseTab = value === true
  installMenu(menuZh)
})

void app.whenReady().then(async () => {
  // The menu is built before the page can say which language it uses, so it starts in the last one used.
  let lastZh = false
  try { lastZh = JSON.parse(readFileSync(languageFile(), 'utf8')).zh === true } catch { /* first run: English */ }
  installMenu(lastZh)
  browser = new BrowserOrchestrator(services, () => mainWindow)
  registerIpcHandlers(
    ipcMain,
    createIpcHandlers({
      desktopState: zh => {
        if (zh !== menuZh) {
          installMenu(zh)
          try { writeFileSync(languageFile(), JSON.stringify({ zh })) } catch { /* the menu language is a convenience only */ }
        }
        return mainWindow?.isFullScreen() ?? false
      },
      version: app.getVersion(),
      platform: process.platform,
      nativeTheme,
      setWindowBackground: (color) => BrowserWindow.getAllWindows().forEach((w) => w.setBackgroundColor(color)),
      services
    }),
    (event) => {
      const e = event as Electron.IpcMainInvokeEvent
      return e.sender === mainWindow?.webContents && e.senderFrame === e.sender.mainFrame
    }
  )

  // A failure to restore last time's workspace must not leave the app without a window.
  try {
    await services.start()
    await services.manager.reopenLast()
  } catch (e) {
    console.error('startup restore failed', e)
  }
  mainWindow = createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
})

let quitting = false
app.on('before-quit', (event) => {
  if (quitting || deferExit(event, 'quit')) return
  // Release the workspace lock and flush logs before exiting.
  event.preventDefault()
  quitting = true
  void services.close().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

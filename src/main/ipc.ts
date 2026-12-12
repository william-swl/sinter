import { IpcChannel, isThemeSource, WINDOW_BACKGROUND, type AppInfo, type ThemeSource } from '../shared/ipc'

export interface IpcDeps {
  version: string
  platform: string
  nativeTheme: { themeSource: ThemeSource; readonly shouldUseDarkColors: boolean }
  setWindowBackground(color: string): void
}

export function createIpcHandlers(deps: IpcDeps) {
  return {
    [IpcChannel.getAppInfo]: (): AppInfo => ({ version: deps.version, platform: deps.platform }),
    [IpcChannel.setTheme]: (source: unknown): void => {
      // Renderer input is untrusted: reject anything outside the contract.
      if (!isThemeSource(source)) throw new Error(`Invalid theme source: ${String(source)}`)
      deps.nativeTheme.themeSource = source
      deps.setWindowBackground(WINDOW_BACKGROUND[deps.nativeTheme.shouldUseDarkColors ? 'dark' : 'light'])
    }
  }
}

export type IpcHandlers = ReturnType<typeof createIpcHandlers>

export function registerIpcHandlers(
  ipcMain: { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void },
  handlers: IpcHandlers
): void {
  ipcMain.handle(IpcChannel.getAppInfo, () => handlers[IpcChannel.getAppInfo]())
  ipcMain.handle(IpcChannel.setTheme, (_event, source) => handlers[IpcChannel.setTheme](source))
}

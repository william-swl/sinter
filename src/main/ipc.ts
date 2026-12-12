import { isAbsolute } from 'node:path'
import { IpcChannel, isThemeSource, WINDOW_BACKGROUND, type AppInfo, type ThemeSource } from '../shared/ipc'
import type { AppServices } from './services'

export interface IpcDeps {
  version: string
  platform: string
  nativeTheme: { themeSource: ThemeSource; readonly shouldUseDarkColors: boolean }
  setWindowBackground(color: string): void
  services: Pick<
    AppServices,
    'current' | 'recent' | 'openDialog' | 'openRecent' | 'removeRecent' | 'providerStatus' | 'resume' | 'history' | 'restore' | 'uiAction'
  >
}

const SNAPSHOT_ID = /^snap_[0-9A-HJKMNP-TV-Z]{26}$/

// Renderer input is untrusted: every handler validates before acting.
function absolutePath(value: unknown): string {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('Expected an absolute path')
  return value
}

function uiDetail(value: unknown): Record<string, string | number | boolean> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid ui action detail')
  const entries = Object.entries(value).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
  if (entries.length > 20) throw new Error('Too many ui action fields')
  return Object.fromEntries(entries.map(([k, v]) => [k.slice(0, 64), typeof v === 'string' ? v.slice(0, 500) : v]))
}

export function createIpcHandlers(deps: IpcDeps) {
  const s = deps.services
  return {
    [IpcChannel.getAppInfo]: (): AppInfo => ({ version: deps.version, platform: deps.platform }),
    [IpcChannel.setTheme]: (source: unknown): void => {
      if (!isThemeSource(source)) throw new Error(`Invalid theme source: ${String(source)}`)
      deps.nativeTheme.themeSource = source
      deps.setWindowBackground(WINDOW_BACKGROUND[deps.nativeTheme.shouldUseDarkColors ? 'dark' : 'light'])
    },
    [IpcChannel.workspaceCurrent]: () => s.current(),
    [IpcChannel.workspaceRecent]: () => s.recent(),
    [IpcChannel.workspaceOpenDialog]: () => s.openDialog('open'),
    [IpcChannel.workspaceCreateDialog]: () => s.openDialog('create'),
    [IpcChannel.workspaceOpenRecent]: (root: unknown) => s.openRecent(absolutePath(root)),
    [IpcChannel.workspaceRemoveRecent]: (root: unknown) => s.removeRecent(absolutePath(root)),
    [IpcChannel.providersStatus]: () => s.providerStatus(),
    [IpcChannel.providersResume]: () => s.resume(),
    [IpcChannel.historyList]: () => s.history(),
    [IpcChannel.historyRestore]: (id: unknown) => {
      if (typeof id !== 'string' || !SNAPSHOT_ID.test(id)) throw new Error('Invalid snapshot id')
      return s.restore(id)
    },
    [IpcChannel.logUiAction]: (action: unknown, detail: unknown) => {
      if (typeof action !== 'string' || !action || action.length > 100) throw new Error('Invalid ui action')
      s.uiAction(action, uiDetail(detail))
    }
  }
}

export type IpcHandlers = ReturnType<typeof createIpcHandlers>

export function registerIpcHandlers(
  ipcMain: { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void },
  handlers: IpcHandlers
): void {
  for (const [channel, handler] of Object.entries(handlers) as [string, (...args: unknown[]) => unknown][]) {
    ipcMain.handle(channel, (_event, ...args) => handler(...args))
  }
}

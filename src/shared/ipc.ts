/**
 * Typed IPC contract shared by main, preload and renderer.
 * Every channel is listed here once; preload exposes exactly these methods as `window.sinter`.
 */
import type { TimelineEntry } from './schema'
import type { ProviderStatus, RecentWorkspace, WorkspaceView } from './workspace'

export type ThemeSource = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export interface AppInfo {
  version: string
  platform: string
}

/** Outcome of opening or creating a workspace; failures are also shown as a native dialog by main. */
export type OpenResult = { status: 'opened'; view: WorkspaceView } | { status: 'canceled' } | { status: 'error'; message: string }

export const IpcChannel = {
  getAppInfo: 'app:getInfo',
  setTheme: 'theme:set',
  workspaceCurrent: 'workspace:current',
  workspaceRecent: 'workspace:recent',
  workspaceOpenDialog: 'workspace:openDialog',
  workspaceCreateDialog: 'workspace:createDialog',
  workspaceOpenRecent: 'workspace:openRecent',
  workspaceRemoveRecent: 'workspace:removeRecent',
  providersStatus: 'providers:status',
  providersResume: 'providers:resume',
  historyList: 'history:list',
  historyRestore: 'history:restore',
  logUiAction: 'log:uiAction'
} as const

/** Main → renderer push events. */
export const IpcEvent = {
  workspaceChanged: 'workspace:changed',
  providersChanged: 'providers:changed',
  traceChanged: 'trace:changed'
} as const

export interface IpcEventPayloads {
  [IpcEvent.workspaceChanged]: WorkspaceView | null
  [IpcEvent.providersChanged]: ProviderStatus
  [IpcEvent.traceChanged]: string
}
export type IpcEventName = keyof IpcEventPayloads

export interface SinterApi {
  getAppInfo(): Promise<AppInfo>
  /** Sync the native window chrome (title bar, background) with the renderer theme. */
  setTheme(source: ThemeSource): Promise<void>
  workspace: {
    current(): Promise<WorkspaceView | null>
    recent(): Promise<RecentWorkspace[]>
    openDialog(): Promise<OpenResult>
    createDialog(): Promise<OpenResult>
    openRecent(root: string): Promise<OpenResult>
    removeRecent(root: string): Promise<void>
  }
  providers: {
    status(): Promise<ProviderStatus>
    resume(): Promise<void>
  }
  history: {
    list(): Promise<TimelineEntry[]>
    restore(snapshotId: string): Promise<void>
  }
  logUiAction(action: string, detail?: Record<string, string | number | boolean>): Promise<void>
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEventPayloads[E]) => void): () => void
}

export const THEME_SOURCES: readonly ThemeSource[] = ['system', 'light', 'dark']

export function isThemeSource(value: unknown): value is ThemeSource {
  return typeof value === 'string' && (THEME_SOURCES as readonly string[]).includes(value)
}

/** Window background per theme; mirrors `--bg-app` in tokens.css to avoid a flash on resize. */
export const WINDOW_BACKGROUND: Record<ResolvedTheme, string> = {
  dark: '#0C0D10',
  light: '#F3F4F7'
}

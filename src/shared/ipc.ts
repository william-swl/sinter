/**
 * Typed IPC contract shared by main, preload and renderer.
 * Every channel is listed here once; preload exposes exactly these methods as `window.sinter`.
 */

export type ThemeSource = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export interface AppInfo {
  version: string
  platform: string
}

export const IpcChannel = {
  getAppInfo: 'app:getInfo',
  setTheme: 'theme:set'
} as const

export interface SinterApi {
  getAppInfo(): Promise<AppInfo>
  /** Sync the native window chrome (title bar, background) with the renderer theme. */
  setTheme(source: ThemeSource): Promise<void>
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

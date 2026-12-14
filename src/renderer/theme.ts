import { useCallback, useEffect, useState } from 'react'
import { isThemeSource, type ResolvedTheme, type ThemeSource } from '../shared/ipc'

/**
 * Theme rules:
 * - With no explicit choice ("system"), follow the OS appearance and react to its changes.
 * - Toggling picks the opposite of what is shown and persists it as an explicit choice; toggling onto what the
 *   system itself shows goes back to following the system, so "system" is reachable again without a settings page.
 * - The resolved theme is written to <html data-theme>, which selects the token set in tokens.css.
 */

export const THEME_STORAGE_KEY = 'sinter.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

export function readThemeSource(): ThemeSource {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeSource(saved) ? saved : 'system'
  } catch {
    return 'system'
  }
}

export function resolveTheme(source: ThemeSource, systemPrefersDark: boolean): ResolvedTheme {
  if (source === 'system') return systemPrefersDark ? 'dark' : 'light'
  return source
}

function systemPrefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches
}

export function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme
}

/** Apply the stored theme synchronously, before React renders, to avoid a flash. */
export function initTheme(): void {
  const source = readThemeSource()
  applyTheme(resolveTheme(source, systemPrefersDark()))
  void window.sinter.setTheme(source)
}

export function useTheme(): { theme: ResolvedTheme; toggleTheme: () => void } {
  const [source, setSource] = useState<ThemeSource>(readThemeSource)
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark)
  const theme = resolveTheme(source, prefersDark)

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY)
    const onChange = (e: MediaQueryListEvent) => setPrefersDark(e.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => applyTheme(theme), [theme])

  const toggleTheme = useCallback(() => {
    const opposite: ResolvedTheme = theme === 'dark' ? 'light' : 'dark'
    const next: ThemeSource = opposite === (prefersDark ? 'dark' : 'light') ? 'system' : opposite
    try {
      if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
      else localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Storage unavailable: the choice simply won't survive a restart.
    }
    setSource(next)
    void window.sinter.setTheme(next)
  }, [theme, prefersDark])

  return { theme, toggleTheme }
}

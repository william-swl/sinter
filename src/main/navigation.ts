import { pathToFileURL } from 'node:url'

/** R-DESK-05: the main window never leaves the app page; only reloads and in-page hash changes are allowed. */
export function isAppNavigation(target: string, appUrl: string): boolean {
  try {
    const a = new URL(target)
    const b = new URL(appUrl)
    return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search
  } catch {
    return false
  }
}

export const rendererFileUrl = (indexHtmlPath: string): string => pathToFileURL(indexHtmlPath).toString()

import i18n from '../i18n'

/** Source tabs encode the cache-relative source path and chunk id; both are validated again in main. */
export const SOURCE_TAB_PREFIX = 'src|'

export function sourceTabId(source: string, chunkId: string): string {
  return `${SOURCE_TAB_PREFIX}${encodeURIComponent(source)}|${chunkId}`
}

export function parseSourceTabId(id: string): { source: string; chunkId: string } | null {
  if (!id.startsWith(SOURCE_TAB_PREFIX)) return null
  const rest = id.slice(SOURCE_TAB_PREFIX.length)
  const split = rest.lastIndexOf('|')
  if (split <= 0) return null
  try {
    return { source: decodeURIComponent(rest.slice(0, split)), chunkId: rest.slice(split + 1) }
  } catch {
    return null
  }
}

/** A slide deck's fragments are slides, any other document's are pages. */
export function sourceTabTitle(source: string, page: number | null): string {
  const where = page ? ` · ${/\.pptx?$/i.test(source) ? i18n.t('source.slide', { n: page }) : `p.${page}`}` : ''
  return `${source.split('/').pop() ?? source}${where}`
}

export const LINKS_TAB_PREFIX = 'lnk|'
export const LEDGER_TAB_ID = 'ledger'

export const linksTabId = (file: string) => `${LINKS_TAB_PREFIX}${encodeURIComponent(file)}`
export function parseLinksTabId(id: string): string | null {
  if (!id.startsWith(LINKS_TAB_PREFIX)) return null
  try {
    return decodeURIComponent(id.slice(LINKS_TAB_PREFIX.length))
  } catch {
    return null
  }
}

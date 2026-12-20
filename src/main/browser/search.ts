/** R-FW-03: a quiet web search for the domain framework. The page is loaded out of sight, read once and closed; anything that needs a person (a check page, a login) ends the search. */

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

/** A page as read by the browser: the address it ended at, its title and its text as Markdown. */
export interface SearchPage {
  open(url: string, signal: AbortSignal): Promise<{ url: string; title: string; markdown: string }>
}

export type DegradeReason = 'captcha' | 'login' | 'offline' | 'timeout' | 'empty' | 'blocked'

/** The search cannot go on without a person; the caller carries on with the sources and what the model already knows. */
export class SearchDegraded extends Error {
  constructor(readonly reason: DegradeReason) {
    super(`Web search stopped: ${reason}`)
  }
}

export const SEARCH_URL = 'https://html.duckduckgo.com/html/?q='
export const MAX_QUERIES = 3
export const MAX_HITS = 8
export const SEARCH_TIMEOUT_MS = 20_000
const SNIPPET_CHARS = 240

const CHECK_PAGE = /captcha|are you (a )?human|unusual traffic|verify you are|人机验证|验证码|安全验证|robot check|bots use duckduckgo too|select all squares|anomaly-modal/i
const LOGIN_PAGE = /sign in to continue|log in to continue|请先登录|登录后/i

/** R-FW-03: what a page that is not a result list says about why. */
export function blockedReason(title: string, markdown: string): DegradeReason | null {
  const head = `${title}\n${markdown.slice(0, 1500)}`
  if (CHECK_PAGE.test(head)) return 'captcha'
  if (LOGIN_PAGE.test(head)) return 'login'
  return null
}

/** Result links are often wrapped in the engine's own redirect (`…/l/?uddg=<address>`); the address behind it is what is kept. */
function unwrap(href: string): string | null {
  try {
    const url = new URL(href, SEARCH_URL)
    const inner = url.searchParams.get('uddg')
    const real = new URL(inner ?? url.href)
    return real.protocol === 'http:' || real.protocol === 'https:' ? real.href : null
  } catch {
    return null
  }
}

/** R-FW-03: `[title](address)` links of the page, minus the engine's own, each with the text that follows as its snippet. */
export function parseSearchResults(markdown: string, max = MAX_HITS): SearchHit[] {
  const engine = 'duckduckgo.com'
  const lines = markdown.split('\n')
  const hits: SearchHit[] = []
  const seen = new Set<string>()
  for (const [i, line] of lines.entries()) {
    // An image (`![alt](src)`) is not a result, and an address may hold balanced parentheses (`…/Foo_(bar)`).
    const m = /(?<!!)\[([^\]]{3,200})\]\(((?:[^()\s]|\([^()\s]*\))+)[^)]*\)/.exec(line)
    if (!m) continue
    const url = unwrap(m[2]!)
    if (!url) continue
    const host = new URL(url).hostname.replace(/\.+$/, '')
    if (host === engine || host.endsWith(`.${engine}`) || seen.has(url)) continue
    seen.add(url)
    const snippet = lines
      .slice(i + 1, i + 4)
      .map((l) => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim())
      .filter(Boolean)[0]
    hits.push({ title: m[1]!.trim(), url, snippet: (snippet ?? '').slice(0, SNIPPET_CHARS) })
    if (hits.length >= max) break
  }
  return hits
}

export interface WebSearchOptions {
  signal: AbortSignal
  /** Whether an address (the final one of a page) is public; a private one ends the search. */
  isPublic: (url: string) => Promise<boolean>
  maxHits?: number
}

/** R-FW-03: up to three queries, one page each; throws {@link SearchDegraded} as soon as a page needs a person or nothing comes back. */
export async function webSearch(page: SearchPage, queries: string[], opts: WebSearchOptions): Promise<SearchHit[]> {
  const hits: SearchHit[] = []
  const seen = new Set<string>()
  const max = opts.maxHits ?? MAX_HITS
  for (const query of queries.slice(0, MAX_QUERIES)) {
    if (opts.signal.aborted) throw new SearchDegraded('timeout')
    let read: Awaited<ReturnType<SearchPage['open']>>
    try {
      read = await page.open(SEARCH_URL + encodeURIComponent(query), opts.signal)
    } catch (e) {
      if (e instanceof SearchDegraded) throw e
      const message = (e as Error).message
      throw new SearchDegraded(opts.signal.aborted || /timed? ?out/i.test(message) ? 'timeout' : /blocked address/i.test(message) ? 'blocked' : 'offline')
    }
    if (!(await opts.isPublic(read.url))) throw new SearchDegraded('blocked')
    const blocked = blockedReason(read.title, read.markdown)
    if (blocked) throw new SearchDegraded(blocked)
    for (const hit of parseSearchResults(read.markdown, max)) {
      if (seen.has(hit.url)) continue
      seen.add(hit.url)
      hits.push(hit)
    }
    if (hits.length >= max) break
  }
  if (!hits.length) throw new SearchDegraded('empty')
  return hits.slice(0, max)
}

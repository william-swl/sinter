// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { blockedReason, parseSearchResults, SearchDegraded, webSearch, type SearchPage } from '../../../src/main/browser/search'

const results = [
  '# results',
  '[Bispecific antibodies — overview](//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fbsab&rut=1)',
  'Formats, mechanisms and clinical use of bispecifics.',
  '[CrossMab technology](https://example.com/crossmab)',
  '',
  'Domain crossover keeps light chains paired.',
  '[Again](https://example.org/bsab)',
  '[Internal](https://html.duckduckgo.com/html/?q=next)'
].join('\n')

const page = (read: (url: string) => ReturnType<SearchPage['open']>): SearchPage => ({ open: (url) => read(url) })
const opts = (over = {}) => ({ signal: new AbortController().signal, isPublic: async () => true, ...over })

describe('framework web search', () => {
  it('[R-FW-03] reads result links with their snippets, unwraps redirects and drops the engine’s own links and repeats', () => {
    expect(parseSearchResults(results)).toEqual([
      { title: 'Bispecific antibodies — overview', url: 'https://example.org/bsab', snippet: 'Formats, mechanisms and clinical use of bispecifics.' },
      { title: 'CrossMab technology', url: 'https://example.com/crossmab', snippet: 'Domain crossover keeps light chains paired.' }
    ])
    expect(parseSearchResults(results, 1)).toHaveLength(1)
  })

  it('[R-FW-03] runs at most three queries and caps the number of results', async () => {
    const seen: string[] = []
    const many = Array.from({ length: 10 }, (_, i) => `[Result ${i}](https://example.com/${i})\nsnippet`).join('\n')
    const hits = await webSearch(page(async (url) => (seen.push(decodeURIComponent(url.split('q=')[1]!)), { url, title: 'r', markdown: many })), ['a', 'b', 'c', 'd'], opts({ maxHits: 4 }))
    expect(hits).toHaveLength(4)
    expect(seen).toEqual(['a'])
    const all = await webSearch(page(async (url) => (seen.push(url), { url, title: 'r', markdown: `[${url.slice(-3)} page](https://example.com/${url.slice(-1)})` })), ['q1', 'q2', 'q3', 'q4'], opts())
    expect(all.map((h) => h.url)).toEqual(['https://example.com/1', 'https://example.com/2', 'https://example.com/3'])
  })

  it('[R-FW-03] a check page or a login wall stops the search instead of being worked around', async () => {
    expect(blockedReason('Verify', 'Please complete the CAPTCHA to continue')).toBe('captcha')
    expect(blockedReason('登录', '请先登录后查看')).toBe('login')
    expect(blockedReason('Results', '[a](https://example.com)')).toBeNull()
    const captcha = page(async (url) => ({ url, title: 'Are you a human?', markdown: 'unusual traffic from your network' }))
    await expect(webSearch(captcha, ['q'], opts())).rejects.toMatchObject({ reason: 'captcha' })
  })

  it('[R-FW-03] offline, a slow page, an empty page, a private address and an abort all end as a degrade with the reason', async () => {
    const reason = async (p: SearchPage, o = opts()) => webSearch(p, ['q'], o).catch((e: unknown) => (e instanceof SearchDegraded ? e.reason : 'other'))
    expect(await reason(page(async () => Promise.reject(new Error('ERR_INTERNET_DISCONNECTED'))))).toBe('offline')
    expect(await reason(page(async () => Promise.reject(new Error('Search timed out'))))).toBe('timeout')
    expect(await reason(page(async (url) => ({ url, title: 'r', markdown: 'nothing here' })))).toBe('empty')
    expect(await reason(page(async (url) => ({ url, title: 'r', markdown: results })), opts({ isPublic: async () => false }))).toBe('blocked')
    const aborted = new AbortController()
    aborted.abort()
    expect(await reason(page(async (url) => ({ url, title: 'r', markdown: results })), opts({ signal: aborted.signal }))).toBe('timeout')
  })

  it('[R-FW-03] an ordinary query about anomalies is not a check page; only the engine’s own challenge is', () => {
    expect(blockedReason('anomaly detection - Results', '[Anomaly detection in time series](https://example.com/a)')).toBeNull()
    expect(blockedReason('DuckDuckGo', 'Unfortunately, bots use DuckDuckGo too. Select all squares containing a duck.')).toBe('captcha')
  })

  it('[R-FW-03] images are not results, addresses may hold parentheses, and only the engine’s own hosts are dropped', () => {
    const md = [
      '![logo](https://example.com/logo.png)',
      '[Mouse (biology)](https://en.wikipedia.org/wiki/Mouse_(biology))',
      'About the animal.',
      '[Notduck](https://notduckduckgo.com/x)',
      '[Help](https://help.duckduckgo.com/y)'
    ].join('\n')
    expect(parseSearchResults(md).map((h) => h.url)).toEqual(['https://en.wikipedia.org/wiki/Mouse_(biology)', 'https://notduckduckgo.com/x'])
  })

  it('[R-FW-03] the engine’s own host is recognised with a trailing dot too', () => {
    expect(parseSearchResults('[Help](https://help.duckduckgo.com./y)\n[Real](https://example.org/z)').map((h) => h.url)).toEqual(['https://example.org/z'])
  })

  it('[R-FW-03] a redirect to an address the browser refused ends the search as blocked', async () => {
    const refused = page(async () => Promise.reject(new Error('Blocked address')))
    await expect(webSearch(refused, ['q'], opts())).rejects.toMatchObject({ reason: 'blocked' })
  })
})

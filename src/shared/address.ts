export const SEARCH_ENGINES = {
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  baidu: 'https://www.baidu.com/s?wd='
} as const
export type SearchEngine = keyof typeof SEARCH_ENGINES

const LOCAL = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d{1,5})?([/?#].*)?$/i
const DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(:\d{1,5})?([/?#].*)?$/iu
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const HOST_PORT = /^[^\s/]+:\d{1,5}(?:[/?#]|$)/

/**
 * R-BRW-05: what the address box means. A full web address is kept; a bare domain gets `https://`, `localhost` or a LAN address gets `http://`;
 * words, or anything that is not an address, are searched with the chosen engine. Any other scheme is left alone for the browser to refuse.
 */
export function normalizeAddressInput(raw: string, engine: SearchEngine = 'google'): string {
  const text = raw.trim()
  if (!text) return ''
  if (/^https?:\/\//i.test(text)) return text
  if (!/\s/.test(text)) {
    if (SCHEME.test(text) && !HOST_PORT.test(text)) return text
    if (LOCAL.test(text)) return 'http://' + text
    if (DOMAIN.test(text)) return 'https://' + text
  }
  return SEARCH_ENGINES[engine] + encodeURIComponent(text)
}

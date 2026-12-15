import { describe, expect, it } from 'vitest'
import { normalizeAddressInput } from '../../src/shared/address'

describe('[R-BRW-05] the address box', () => {
  it.each([
    ['https://a.example/x', 'https://a.example/x'],
    ['HTTP://a.example', 'HTTP://a.example'],
    ['arxiv.org', 'https://arxiv.org'],
    ['github.com/foo/bar?x=1', 'https://github.com/foo/bar?x=1'],
    ['example.co.uk', 'https://example.co.uk'],
    ['localhost:3000', 'http://localhost:3000'],
    ['127.0.0.1:8080/x', 'http://127.0.0.1:8080/x'],
    ['192.168.1.5', 'http://192.168.1.5'],
    ['  arxiv.org  ', 'https://arxiv.org']
  ])('%s is an address', (input, expected) => expect(normalizeAddressInput(input)).toBe(expected))

  it('words and sentences are searched with the chosen engine', () => {
    expect(normalizeAddressInput('bispecific antibody', 'google')).toBe('https://www.google.com/search?q=bispecific%20antibody')
    expect(normalizeAddressInput('transformer', 'duckduckgo')).toBe('https://duckduckgo.com/?q=transformer')
    expect(normalizeAddressInput('双特异性抗体', 'baidu')).toBe('https://www.baidu.com/s?wd=%E5%8F%8C%E7%89%B9%E5%BC%82%E6%80%A7%E6%8A%97%E4%BD%93')
    expect(normalizeAddressInput('a.b c.d', 'bing')).toBe('https://www.bing.com/search?q=a.b%20c.d')
  })

  it('[R-BRW-05] a machine on the network with a port is an address; file names and Chinese text next to dots are not', () => {
    expect(normalizeAddressInput('nas:8080')).toBe('http://nas:8080')
    expect(normalizeAddressInput('devbox:3000/docs')).toBe('http://devbox:3000/docs')
    for (const text of ['react.js', 'notes.md', 'a.yaml', 'config.json', '3.5版本', '中文.com版'])
      expect(normalizeAddressInput(text)).toContain('google.com/search')
    // A file ending with a path after the domain is still an address.
    expect(normalizeAddressInput('example.org/readme.md')).toBe('https://example.org/readme.md')
  })

  it('another scheme is left for the browser to refuse, never searched', () => {
    expect(normalizeAddressInput('file:///etc/passwd')).toBe('file:///etc/passwd')
    expect(normalizeAddressInput('javascript:alert(1)')).toBe('javascript:alert(1)')
    expect(normalizeAddressInput('')).toBe('')
  })
})

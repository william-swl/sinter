// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { extractLinks, normalizeUrl } from '../../../src/main/sources/links'

const REPORT = `# Report

Knob mutations drive pairing ([Nature](https://doi.org/10.1038/x)). See also https://example.org/blog/knobs.

A second point cites the same paper again: <https://doi.org/10.1038/x#sec2> and a preprint [arXiv](https://arxiv.org/pdf/1706.03762.pdf).

Footnote reference.[^2]

[^2]: Details at https://doi.org/10.1038/x, and mailto:someone@example.org is ignored.

## References

1. Vaswani et al. https://arxiv.org/pdf/1706.03762.pdf
2. Local file file:///etc/passwd and relative [x](../notes.md) and javascript:alert(1)
[3] Wiki https://en.wikipedia.org/wiki/Knob_(disambiguation).
`

describe('link extraction', () => {
  it('[R-SRC-04] finds every http(s) link once, with each place it appears', () => {
    const links = extractLinks(REPORT)
    expect(links.map((l) => l.url)).toEqual([
      'https://doi.org/10.1038/x',
      'https://example.org/blog/knobs',
      'https://arxiv.org/pdf/1706.03762.pdf',
      'https://en.wikipedia.org/wiki/Knob_(disambiguation)'
    ])
    expect(links[0]!.places).toEqual([
      { type: 'paragraph', index: '1' },
      { type: 'paragraph', index: '2' },
      { type: 'footnote', index: '2' }
    ])
    expect(links[2]).toMatchObject({ kind: 'pdf', places: [{ type: 'paragraph', index: '2' }, { type: 'reference', index: '1' }] })
    expect(links[3]!.places).toEqual([{ type: 'reference', index: '3' }])
    expect(links[1]!.kind).toBe('web')
  })

  it('[R-SRC-04] ignores other schemes, relative links and credentials', () => {
    expect(extractLinks('[a](ftp://x.org/f) <mailto:a@b.c> [b](/rel) https://user:pw@example.org/x javascript:alert(1)')).toEqual([])
    expect(normalizeUrl('https://Example.org:443/a#frag')).toBe('https://example.org/a')
    expect(normalizeUrl('not a url')).toBeNull()
  })

  it('[R-SRC-04] numbers paragraphs by blank-line blocks and understands a Chinese reference heading', () => {
    const links = extractLinks('第一段 https://a.example/1\n\n第二段\n仍是第二段 https://b.example/2\n\n## 参考文献\n\nhttps://c.example/3\n')
    expect(links.map((l) => [l.url, l.places[0]])).toEqual([
      ['https://a.example/1', { type: 'paragraph', index: '1' }],
      ['https://b.example/2', { type: 'paragraph', index: '2' }],
      ['https://c.example/3', { type: 'reference', index: '1' }]
    ])
  })

  it('[R-SRC-04] a document without links gives an empty list', () => {
    expect(extractLinks('# Title\n\nNothing to follow here.')).toEqual([])
  })
})

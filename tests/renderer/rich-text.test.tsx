import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { markCitations, RichText } from '../../src/renderer/chat/RichText'
import type { Citation } from '../../src/shared/workspace'

const citation: Citation = { raw: '[^raw/paper.pdf#p3_chunk2]', source: 'raw/paper.pdf', chunkId: 'p3_chunk2', page: 3, status: 'valid' }

it('[R-CTX-06] renders headings, lists, tables and code blocks', () => {
  const md = '## Short answer\n\n- one\n- two\n\n1. first\n\n| Option | Heavy |\n| --- | --- |\n| KiH | yes |\n\n```py\ndef pair(h, l):\n    return h * l\n```\n\nUse `T366W` here.'
  const { container } = render(<RichText text={md} />)
  expect(container.querySelector('h4')).toHaveTextContent('Short answer')
  expect(container.querySelectorAll('ul li')).toHaveLength(2)
  expect(container.querySelectorAll('ol li')).toHaveLength(1)
  expect(container.querySelectorAll('table th')).toHaveLength(2)
  expect(container.querySelector('td')).toHaveTextContent('KiH')
  expect(container.querySelector('pre code')?.textContent).toContain('return h * l')
  const inline = [...container.querySelectorAll('code')].find((c) => c.textContent === 'T366W')!
  expect(inline.closest('pre')).toBeNull()
})

it('[R-CTX-06] renders inline and display LaTeX with KaTeX', () => {
  const { container } = render(<RichText text={'Probability $p_h \\cdot p_l$ and\n\n$$\n\\frac{n_{ok}}{n}\n$$'} />)
  expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2)
  expect(container.querySelector('.katex-display')).not.toBeNull()
})

it('[R-ING-14] readable citations stay clickable inside Markdown, and unknown ones stay plain text', () => {
  const onClick = vi.fn()
  render(<RichText text={'- Fact [^raw/paper.pdf#p3_chunk2]\n- Other [^raw/gone.pdf#p1_chunk1]'} citations={[citation]} onCitation={onClick} />)
  fireEvent.click(screen.getByTestId('citation'))
  expect(onClick).toHaveBeenCalledWith(citation)
  expect(screen.getAllByTestId('citation')).toHaveLength(1)
  expect(screen.getByText('[^raw/gone.pdf#p1_chunk1]')).toBeInTheDocument()
  expect(markCitations('a [^x.pdf#c1] b [^y.pdf#c2]').anchors).toEqual(['[^x.pdf#c1]', '[^y.pdf#c2]'])
})

it('[R-CTX-06] never injects HTML, and only https links are links', () => {
  const { container } = render(<RichText text={'<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n[ok](https://a.example/p) [bad](javascript:alert(1)) [http](http://a.example)'} />)
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('script')).toBeNull()
  const links = container.querySelectorAll('a')
  expect(links).toHaveLength(1)
  expect(links[0]).toHaveAttribute('href', 'https://a.example/p')
  expect(links[0]).toHaveAttribute('target', '_blank')
  expect(container.textContent).toContain('bad')
})

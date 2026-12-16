import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { markCitations, RichText } from '../../src/renderer/chat/RichText'
import { useLearning } from '../../src/renderer/store/learning'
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

it('[R-CTX-06] never injects HTML; http and https links are links, anything else is plain text', () => {
  const { container } = render(<RichText text={'<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n[ok](https://a.example/p) [bad](javascript:alert(1)) [plain](http://a.example)'} />)
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('script')).toBeNull()
  const links = [...container.querySelectorAll('a')]
  expect(links.map((l) => l.getAttribute('href'))).toEqual(['https://a.example/p', 'http://a.example'])
  expect(container.textContent).toContain('bad')
})

it('[R-CTX-10] a link opens in the built-in browser; Alt or ⌘ opens the system browser', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  render(<RichText text="[site](https://a.example/p)" />)
  const link = screen.getByRole('link', { name: 'site' })
  fireEvent.click(link)
  expect(open).not.toHaveBeenCalled()
  expect(useLearning.getState().target).toMatchObject({ data: 'browser' })
  fireEvent.click(link, { altKey: true })
  expect(open).toHaveBeenCalledWith('https://a.example/p', '_blank', 'noopener')
})

it('[R-ING-14] a citation written inside a code block or inline code is left exactly as written; outside code it still links', () => {
  const md = 'Real [^raw/paper.pdf#p3_chunk2].\n\n```\nexample: [^raw/paper.pdf#p3_chunk2]\n```\n\nand `[^raw/paper.pdf#p3_chunk2]` inline'
  const { container } = render(<RichText text={md} citations={[citation]} />)
  expect(screen.getAllByTestId('citation')).toHaveLength(1)
  expect(container.querySelector('pre')!.textContent).toContain('example: [^raw/paper.pdf#p3_chunk2]')
  expect([...container.querySelectorAll('code')].some((c) => c.textContent === '[^raw/paper.pdf#p3_chunk2]')).toBe(true)
  const marked = markCitations('a [^x.pdf#c1]\n```\n[^y.pdf#c2]\n```\n`[^z.pdf#c3]` [^w.pdf#c4]')
  expect(marked.anchors).toEqual(['[^x.pdf#c1]', '[^w.pdf#c4]'])
  // An unclosed fence (the answer is still streaming) is code up to the end.
  expect(markCitations('ok [^a.pdf#c1]\n```py\n[^b.pdf#c2]').anchors).toEqual(['[^a.pdf#c1]'])
})

it('[R-CTX-10] a code block has a copy button that copies exactly the code', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<RichText text={'```py\ndef pair(h, l):\n    return h * l\n```'} />)
  fireEvent.click(screen.getByTestId('copy-code'))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('def pair(h, l):\n    return h * l'))
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

it('[R-CTX-10] re-rendering an answer keeps its DOM, so a text selection made in it survives an update', () => {
  const { container, rerender } = render(<RichText text={'Some **bold** text with `code`.'} citations={[]} />)
  const before = container.querySelector('p')!
  const strong = container.querySelector('strong')!
  rerender(<RichText text={'Some **bold** text with `code`.'} citations={[citation]} onCitation={() => {}} />)
  expect(container.querySelector('p')).toBe(before)
  expect(container.querySelector('strong')).toBe(strong)
  window.getSelection()!.selectAllChildren(before)
  rerender(<RichText text={'Some **bold** text with `code`.'} citations={[]} />)
  expect(window.getSelection()!.toString()).toBe('Some bold text with code.')
})

it('[R-CTX-14] a citation is a readable chip with the document and page, and shows its check and passage on hover', async () => {
  const { fake } = await import('./fake-sinter')
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'The antibody binds both targets with high affinity.' } as never)
  render(<RichText text={`Evidence ${citation.raw}.`} citations={[citation]} />)
  const chip = screen.getByTestId('citation')
  expect(chip).toHaveTextContent('paper.pdf · p.3')
  expect(chip).not.toHaveTextContent('chunk')
  fireEvent.mouseEnter(chip.parentElement!)
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Verified against cache')
  expect(await screen.findByText(/binds both targets/)).toBeInTheDocument()
  fireEvent.mouseLeave(chip.parentElement!)
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  useLearning.getState().reset()
  vi.mocked(fake().source.read).mockResolvedValue({ text: "Fresh passage" } as never)
  fireEvent.mouseEnter(chip.parentElement!)
  expect(await screen.findByText("Fresh passage")).toBeVisible()
})

it('[R-CTX-14] a fenced code block has a bar with its language and a copy button, and is highlighted', () => {
  const { container } = render(<RichText text={'```python\nprint("hi")  # note\n```'} />)
  expect(screen.getByText('python')).toBeInTheDocument()
  expect(screen.getByTestId('copy-code')).toBeInTheDocument()
  expect(container.querySelector('.hljs-string')).not.toBeNull()
  expect(container.querySelector('.hljs-comment')).not.toBeNull()
})

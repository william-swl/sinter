import type { Citation, SourcePassage } from '../../src/shared/workspace'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { RichText } from '../../src/renderer/chat/RichText'
import { setLanguage } from '../../src/renderer/i18n'
import { SourceView } from '../../src/renderer/source/SourceView'
import { sourceTabId } from '../../src/renderer/source/tab'
import { fake } from './fake-sinter'

const citation: Citation = {
  raw: '[^raw/paper.pdf#p3_chunk2]',
  source: 'raw/paper.pdf',
  chunkId: 'p3_chunk2',
  page: 3,
  status: 'valid'
}

const passage: SourcePassage = {
  source: 'raw/paper.pdf',
  chunkId: 'p3_chunk2',
  page: 3,
  range: null,
  title: 'Chain pairing',
  sectionTitle: 'Interface',
  anchor: citation.raw,
  fingerprint: '0123456789abcdef',
  status: 'valid',
  text: 'The knob fits the cavity.',
  before: 'Before. ',
  after: ' After.',
  extraction: 'text',
  risk: ['columns'],
  render: null
}

beforeEach(async () => {
  await setLanguage('en')
  vi.mocked(fake().source.read).mockResolvedValue(passage)
})

it('[R-ING-14] renders a citation as a button and reports the clicked reference', () => {
  const onClick = vi.fn()
  render(<RichText text="Answer with evidence [^raw/paper.pdf#p3_chunk2]." citations={[citation]} onCitation={onClick} />)
  fireEvent.click(screen.getByTestId('citation'))
  expect(onClick).toHaveBeenCalledWith(citation)
})

it('[R-ING-14] marks stale citations without pretending they are valid', () => {
  render(<RichText text="[^raw/paper.pdf#p3_chunk2]" citations={[{ ...citation, status: 'source_changed' }]} onCitation={() => {}} />)
  expect(screen.getByTestId('citation')).toHaveClass('text-review')
})

it('[R-DESK-04][R-ING-14] shows the cited passage with page, extraction and risk labels', async () => {
  render(<SourceView id={sourceTabId(passage.source, passage.chunkId)} />)
  expect(await screen.findByText('Chain pairing')).toBeVisible()
  expect(screen.getByTestId('source-place')).toHaveTextContent('Page 3')
  // The anchor, fingerprint and extraction method are behind the verification badge, not on the first screen.
  expect(screen.queryByText('Text layer')).not.toBeInTheDocument()
  expect(screen.queryByText(/p3_chunk2/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByTestId('source-badge'))
  expect(within(screen.getByTestId('source-details')).getByText('Text layer')).toBeVisible()
  expect(screen.getByText('Two columns')).toBeVisible()
  expect(screen.getByText('The knob fits the cavity.')).toBeVisible()
  expect(fake().source.read).toHaveBeenCalledWith('raw/paper.pdf', 'p3_chunk2')
})

it('[R-ING-17] shows an XLSX range as a grid with the sheet range and format risks', async () => {
  vi.mocked(fake().source.read).mockResolvedValue({
    ...passage,
    source: 'raw/kd.xlsx',
    chunkId: 'sheet1_A1-C3',
    page: null,
    range: 'A1:C3',
    extraction: 'xlsx',
    text: '| # | A | B |\n| --- | --- | --- |\n| 1 | KiH | 12.5% (raw 0.125) {=B2/100} |\n| 2 | a\\|b |  |',
    before: '',
    after: '',
    risk: ['formula_cache', 'charts_skipped']
  })
  render(<SourceView id={sourceTabId('raw/kd.xlsx', 'sheet1_A1-C3')} />)
  expect(await screen.findByTestId('source-grid')).toBeVisible()
  expect(screen.getByTestId('source-place')).toHaveTextContent('A1:C3')
  fireEvent.click(screen.getByTestId('source-badge'))
  expect(screen.getByText('XLSX native cells')).toBeVisible()
  expect(screen.getByText('12.5% (raw 0.125) {=B2/100}')).toBeVisible()
  expect(screen.getByText('a|b')).toBeVisible()
  expect(screen.getByText('Cached formula results may be stale')).toBeVisible()
  expect(screen.queryByText(/^p\./)).toBeNull()
})

it('[R-ING-20] labels a PPTX citation with its slide number and visual risks', async () => {
  vi.mocked(fake().source.read).mockResolvedValue({
    ...passage,
    source: 'raw/deck.pptx',
    chunkId: 'slide12_chunk1',
    page: 12,
    extraction: 'pptx',
    text: 'Text: Pilot → Review → Launch',
    risk: ['smartart', 'connectors']
  })
  render(<SourceView id={sourceTabId('raw/deck.pptx', 'slide12_chunk1')} />)
  expect(await screen.findByTestId('source-place')).toHaveTextContent('Slide 12')
  fireEvent.click(screen.getByTestId('source-badge'))
  expect(screen.getByText('PPTX native objects')).toBeVisible()
  expect(screen.getByText('SmartArt not recovered')).toBeVisible()
  expect(screen.getByText('Connectors not recovered')).toBeVisible()
  expect(screen.queryByText('p.12')).toBeNull()
})

it('[R-ING-21] explains unread slides, offers a PDF and retries only when a retry can help', async () => {
  const deck = { ...passage, source: 'raw/deck.pptx', chunkId: 'slide1_chunk1', page: 1, extraction: 'pptx' as const, risk: ['smartart', 'no_render'] }
  vi.mocked(fake().source.read).mockResolvedValue({ ...deck, render: { cause: 'mapping', pages: [12, 15], pdf_pages: 22, slides: 23 } })
  const view = render(<SourceView id={sourceTabId('raw/deck.pptx', 'slide1_chunk1')} />)
  expect(await screen.findByTestId('render-banner')).toHaveTextContent('Slides 12, 15 were not read visually.')
  expect(screen.getByTestId('render-banner')).toHaveTextContent('22 pages but the deck has 23 visible slides')
  expect(screen.getByText('No page image')).toBeVisible()
  expect(within(screen.getByTestId('render-banner')).queryByText('Retry')).toBeNull()
  fireEvent.click(screen.getByText('Add PDF'))
  expect(fake().ingest.pick).toHaveBeenCalled()
  fireEvent.click(screen.getByText('Dismiss'))
  expect(screen.queryByTestId('render-banner')).toBeNull()
  view.unmount()
  vi.mocked(fake().source.read).mockResolvedValue({ ...deck, render: { cause: 'timeout', pages: [12] } })
  render(<SourceView id={sourceTabId('raw/deck.pptx', 'slide1_chunk1')} />)
  fireEvent.click(within(await screen.findByTestId('render-banner')).getByText('Retry'))
  expect(fake().ingest.reingest).toHaveBeenCalledWith('raw/deck.pptx')
})

it('[R-ING-14] offers re-ingest when the source bytes changed', async () => {
  vi.mocked(fake().source.read).mockResolvedValue({ ...passage, status: 'source_changed' })
  render(<SourceView id={sourceTabId(passage.source, passage.chunkId)} />)
  expect(await screen.findByTestId('source-stale')).toBeVisible()
  fireEvent.click(screen.getByText('Re-ingest source'))
  expect(fake().ingest.reingest).toHaveBeenCalledWith('raw/paper.pdf')
})

it('[R-CTX-08] shows a stop button while a reply streams', async () => {
  const { ChatView } = await import('../../src/renderer/chat/ChatView')
  render(
    <ChatView
      session={{
        id: 'sess_1',
        title: 'Q',
        conceptId: null,
        questionId: null,
        parentSessionId: null,
        createdAt: 't',
        summary: '',
        summaryFinal: false,
        busy: true,
        messages: [],
        context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(fake().session.cancel).toHaveBeenCalledWith('sess_1')
})

it('[R-ING-26] a fragment that cannot be read keeps the stepper so the next one is one click away, and a retry reads it again', async () => {
  const outline = { source: 'raw/paper.pdf', title: 'P', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p3_chunk2', sectionId: 's1', page: 3 }, { id: 'p4_chunk1', sectionId: 's1', page: 4 }] }
  vi.mocked(fake().source.outline).mockResolvedValue(outline)
  vi.mocked(fake().source.read).mockRejectedValueOnce(new Error('x')).mockResolvedValue(passage)
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p3_chunk2')} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read')
  expect(await screen.findByTestId('source-stepper')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByTestId('source-text')).toHaveTextContent('The knob fits the cavity.')
})

it('[R-ING-26] turning the page renames the tab after it, and a deck’s fragments are slides, not pages', async () => {
  const { useLearning } = await import('../../src/renderer/store/learning')
  const { sourceTabTitle } = await import('../../src/renderer/source/tab')
  expect(sourceTabTitle('raw/paper.pdf', 3)).toBe('paper.pdf · p.3')
  expect(sourceTabTitle('raw/deck.pptx', 3)).toBe('deck.pptx · Slide 3')
  expect(sourceTabTitle('raw/notes.md', null)).toBe('notes.md')
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p3_chunk2')} />)
  await screen.findByTestId('source-text')
  expect(useLearning.getState().retitle).toEqual({ id: sourceTabId('raw/paper.pdf', 'p3_chunk2'), title: 'paper.pdf · p.3' })
})

it('[R-ING-26] the arrow keys scroll a table that is wider than the view instead of turning the page', async () => {
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/book.xlsx', title: 'B', sections: [{ id: 's1', title: 'S' }], chunks: [{ id: 'a', sectionId: 's1', page: null }, { id: 'b', sectionId: 's1', page: null }] })
  vi.mocked(fake().source.read).mockResolvedValue({ ...passage, source: 'raw/book.xlsx', chunkId: 'a', page: null, extraction: 'xlsx', text: '| # | A |\n| - | - |\n| 1 | x |' })
  render(<SourceView id={sourceTabId('raw/book.xlsx', 'a')} />)
  const grid = await screen.findByTestId('source-grid')
  Object.defineProperty(grid, 'scrollWidth', { value: 900, configurable: true })
  Object.defineProperty(grid, 'clientWidth', { value: 300, configurable: true })
  await waitFor(() => expect(screen.getByTestId('source-position')).toHaveTextContent('Section 1 of 2'))
  fireEvent.keyDown(grid, { key: 'ArrowRight' })
  expect(screen.getByTestId('source-position')).toHaveTextContent('Section 1 of 2')
  Object.defineProperty(grid, 'scrollWidth', { value: 300, configurable: true })
  fireEvent.keyDown(grid, { key: 'ArrowRight' })
  await waitFor(() => expect(screen.getByTestId('source-position')).toHaveTextContent('Section 2 of 2'))
})

it('[R-ING-26] opening a file that is still being processed says so and offers nothing to start; a failed outline says so', async () => {
  const { openRawFile } = await import('../../src/renderer/source/open')
  const { useToasts } = await import('../../src/renderer/store/toasts')
  const i18n = (await import('../../src/renderer/i18n')).default
  useToasts.setState({ toasts: [] })
  await openRawFile('raw/a.pdf', 'a.pdf', { indexed: false, busy: true, t: i18n.t.bind(i18n) })
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'This file is still being processed. It can be opened when it is done.' })
  expect(useToasts.getState().toasts[0]!.action).toBeUndefined()
  vi.mocked(fake().source.outline).mockRejectedValueOnce(new Error('x'))
  await openRawFile('raw/a.pdf', 'a.pdf', { indexed: true, busy: false, t: i18n.t.bind(i18n) })
  expect(useToasts.getState().toasts.at(-1)?.title).toBe('Could not read this citation.')
})

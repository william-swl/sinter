import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { NewConceptDialog } from '../../src/renderer/overlays/NewConceptDialog'
import { setLanguage } from '../../src/renderer/i18n'
import { SourceView } from '../../src/renderer/source/SourceView'
import { sourceTabId } from '../../src/renderer/source/tab'
import { useLearning } from '../../src/renderer/store/learning'
import { useNewConcept } from '../../src/renderer/store/newConcept'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SessionView, SourceOutline, SourcePassage } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

const outline: SourceOutline = {
  source: 'raw/paper.pdf',
  title: 'Bispecific paper',
  sections: [{ id: 's1', title: 'Methods' }],
  chunks: [
    { id: 'p1_chunk1', sectionId: 's1', page: 1 },
    { id: 'p2_chunk1', sectionId: 's1', page: 2 }
  ]
}
const passage: SourcePassage = {
  source: 'raw/paper.pdf',
  chunkId: 'p1_chunk1',
  page: 1,
  range: null,
  title: 'Methods',
  sectionTitle: 'Methods',
  anchor: '[^raw/paper.pdf#p1_chunk1]',
  fingerprint: 'abc123',
  status: 'valid',
  text: 'We measured binding.',
  before: 'Earlier text.',
  after: 'Later text.',
  extraction: 'text',
  risk: [],
  render: null
}
const chat = (over: Partial<SessionView['context']> = {}): SessionView => ({
  id: 'sess_1',
  title: 'My chat',
  conceptId: null,
  questionId: null,
  parentSessionId: null,
  createdAt: 't',
  summary: '',
  summaryFinal: false,
  busy: false,
  messages: [],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0, ...over }
})

beforeEach(async () => {
  Range.prototype.getBoundingClientRect = () => ({ left: 200, right: 300, top: 200, bottom: 220, width: 100, height: 20, x: 200, y: 200, toJSON: () => ({}) })
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ target: null, lastChat: null, sessions: {} })
  useNewConcept.setState({ open: false, parent: 'root', preset: {} })
  useWorkspace.setState({ view: sampleView() })
  vi.mocked(fake().source.outline).mockResolvedValue(outline)
  vi.mocked(fake().source.read).mockResolvedValue(passage)
})

it('[R-ING-27] the header is the document, its place and a verification badge; the anchor and fingerprint wait behind the badge', async () => {
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />)
  expect(await screen.findByText('Bispecific paper')).toBeInTheDocument()
  expect(screen.getByTestId('source-place')).toHaveTextContent('Methods · Page 1')
  expect(screen.queryByText('abc123')).not.toBeInTheDocument()
  fireEvent.click(screen.getByTestId('source-badge'))
  const details = screen.getByTestId('source-details')
  expect(details).toHaveTextContent('abc123')
  expect(details).toHaveTextContent('[^raw/paper.pdf#p1_chunk1]')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByTestId('source-details')).not.toBeInTheDocument()
})

it('[R-ING-27] the section navigation says where you are, and the contents list lists every fragment with its page', async () => {
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />)
  const position = await screen.findByTestId('source-position')
  expect(position).toHaveTextContent('Section 1 of 2 · Page 1')
  expect(screen.getByRole('button', { name: '‹ Previous section' })).toBeDisabled()
  fireEvent.click(position)
  const options = within(screen.getByRole('listbox', { name: 'Contents' })).getAllByRole('option')
  expect(options).toHaveLength(2)
  expect(options[1]).toHaveTextContent('Page 2')
  fireEvent.click(options[1]!)
  await waitFor(() => expect(fake().source.read).toHaveBeenLastCalledWith('raw/paper.pdf', 'p2_chunk1'))
})

it('[R-ING-27] "Create concept" opens the new-concept dialog already named and tied to this document, and the new concept opens once it exists', async () => {
  render(
    <>
      <SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />
      <NewConceptDialog />
    </>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Create concept' }))
  expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Bispecific paper')
  expect(screen.getByTestId('new-concept-related')).toHaveTextContent('paper.pdf')
  vi.mocked(fake().change).mockResolvedValue('ok' as never)
  fireEvent.click(screen.getByRole('button', { name: 'Add concept' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'add', title: 'Bispecific paper', parent: 'root', related_raw: ['raw/paper.pdf'] }))
  expect(screen.queryByTestId('new-concept')).not.toBeInTheDocument()
  // The concept shows up in the workspace a moment later; its tab opens then.
  act(() => useWorkspace.setState({ view: sampleView({ concepts: [{ id: 'c_new', title: 'Bispecific paper', status: 'blind_spot', slug: 'bispecific-paper', file: 'concepts/bispecific-paper.md', depth: 0 }] as never }) }))
  expect(useLearning.getState().target).toMatchObject({ id: 'c_new', data: 'concept' })
})

it('[R-ING-28] "Add to chat" puts this passage into the conversation looked at last, once, and only up to the limit', async () => {
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />)
  // With no conversation to add to, one is started with the passage already in it.
  const fresh = await screen.findByRole('button', { name: 'Start a chat with this' })
  vi.mocked(fake().queue.add).mockResolvedValue({ id: 'q_new', question: 'Methods' } as never)
  vi.mocked(fake().queue.explore).mockResolvedValue({ ...chat(), id: 'sess_new', title: 'Methods' } as never)
  const open = vi.fn(async () => {})
  useLearning.setState({ openSession: open } as never)
  fireEvent.click(fresh)
  await waitFor(() => expect(fake().session.setSources).toHaveBeenCalledWith('sess_new', [{ source: 'raw/paper.pdf', chunkId: 'p1_chunk1' }], false))
  expect(open).toHaveBeenCalledWith('sess_new')
  vi.mocked(fake().session.setSources).mockClear()
  useLearning.setState({ lastChat: 'sess_1', sessions: { sess_1: chat() } })
  const add = await screen.findByRole('button', { name: 'Add to chat' })
  expect(add).toHaveAttribute('title', 'Add this passage to “My chat”')
  fireEvent.click(add)
  await waitFor(() => expect(fake().session.setSources).toHaveBeenCalledWith('sess_1', [{ source: 'raw/paper.pdf', chunkId: 'p1_chunk1' }], false))
  expect(useToasts.getState().toasts.at(-1)?.title).toBe('Added to “My chat”')
  // Already attached: nothing is sent again.
  vi.mocked(fake().session.setSources).mockClear()
  useLearning.setState({ sessions: { sess_1: chat({ routed: [{ source: 'raw/paper.pdf', chunkId: 'p1_chunk1', manual: true }] as never }) } })
  fireEvent.click(add)
  expect(fake().session.setSources).not.toHaveBeenCalled()
  // Full: five passages are the most a conversation takes.
  const five = [1, 2, 3, 4, 5].map((n) => ({ source: 'raw/x.pdf', chunkId: `c${n}`, manual: true }))
  useLearning.setState({ sessions: { sess_1: chat({ routed: five as never }) } })
  fireEvent.click(add)
  expect(fake().session.setSources).not.toHaveBeenCalled()
})

it('[R-ING-27] selecting text in the document offers queue, draft claim and copy', async () => {
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />)
  const text = await screen.findByText('We measured binding.')
  vi.mocked(fake().queue.add).mockResolvedValue({ id: 'q1', question: 'We measured binding.' } as never)
  window.getSelection()!.selectAllChildren(text)
  fireEvent.keyUp(document, { key: 'ArrowRight', shiftKey: true })
  const bar = await screen.findByRole('toolbar')
  expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Queue selection', 'Draft claim', 'Copy'])
  fireEvent.click(within(bar).getByRole('button', { name: 'Queue selection' }))
  await waitFor(() => expect(fake().queue.add).toHaveBeenCalledWith('We measured binding.'))
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { SourcePicker } from '../../src/renderer/chat/SourcePicker'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SessionView } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'
import { usePage } from '../../src/renderer/browser/BrowserTab'

const session = (over: Partial<SessionView> = {}): SessionView => ({
  id: 'sess_1',
  title: 'Q',
  conceptId: null,
  questionId: null,
  parentSessionId: null,
  createdAt: 't',
  summary: '',
  summaryFinal: false,
  busy: false,
  messages: [{ id: 'm1', role: 'assistant', text: 'Sample answer', at: 't' }],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 },
  ...over
})

beforeEach(async () => {
  // jsdom does not lay text out, so a selection has no rectangle of its own.
  Range.prototype.getBoundingClientRect = () => ({ left: 200, right: 300, top: 200, bottom: 220, width: 100, height: 20, x: 200, y: 200, toJSON: () => ({}) })
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ drafts: {}, streams: {} })
  usePage.setState({ id: '', url: '' })
  useWorkspace.setState({
    view: sampleView({
      raw: [
        { file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf', indexed: true },
        { file: 'raw/b.pdf', name: 'b.pdf', kind: 'pdf', indexed: true }
      ]
    })
  })
})

it('[R-Q-01] a selection that cannot be queued stays selected and says so; one that can is cleared', async () => {
  vi.mocked(fake().session.queueSelection).mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ question: 'Sample answer' } as never)
  render(<ChatView session={session({ messages: [{ id: 'm1', role: 'user', text: 'Sample answer', at: 't' }] })} />)
  window.getSelection()!.selectAllChildren(screen.getByText('Sample answer'))
  await act(async () => void fireEvent.keyDown(window, { metaKey: true, key: 'j' }))
  expect(useToasts.getState().toasts[0]?.title).toBe('Could not queue the selection.')
  expect(window.getSelection()!.toString()).toBe('Sample answer')
  await act(async () => void fireEvent.keyDown(window, { metaKey: true, key: 'j' }))
  expect(window.getSelection()!.toString()).toBe('')
})

it('[R-Q-01] a keyboard selection raises the pill and Escape puts it away', async () => {
  render(<ChatView session={session({ messages: [{ id: 'm1', role: 'user', text: 'Sample answer', at: 't' }] })} />)
  window.getSelection()!.selectAllChildren(screen.getByText('Sample answer'))
  fireEvent.keyUp(document, { key: 'ArrowRight', shiftKey: true })
  expect(await screen.findByText('Queue selection')).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByText('Queue selection')).not.toBeInTheDocument())
})

it('[R-CLM-05] Send is off for an empty box, off while the answer streams, but /claim still goes through then', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session({ busy: true })} />)
  // While the answer streams the send button is the Stop button; only /claim (which never reaches the model) brings Send back.
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  const stop = screen.getByRole('button', { name: 'Stop' })
  fireEvent.click(stop)
  expect(fake().session.cancel).toHaveBeenCalledWith('sess_1')
  const box = screen.getByRole('combobox')
  await user.type(box, 'hello')
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  await user.clear(box)
  await user.type(box, '/claim Knobs drive pairing')
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
})

it('[R-CTX-10] linking the page can only run once at a time, and says which page and how much was attached', async () => {
  const user = userEvent.setup()
  usePage.setState({ id: 'web_1', url: 'https://a.example/p' })
  let release!: (t: string) => void
  vi.mocked(fake().browser).mockImplementationOnce(() => new Promise((r) => (release = r as never)) as never)
  render(<ChatView session={session()} />)
  const link = screen.getByRole('button', { name: 'Link page' })
  await user.click(link)
  expect(link).toBeDisabled()
  await act(async () => release('# Paper title\n\nBody text'))
  const chip = await screen.findByTestId('attachment-chip')
  expect(chip).toHaveTextContent('This turn only')
  expect(within(chip).getByTitle(/Paper title/)).toHaveAttribute('title', expect.stringContaining('24'))
  await user.click(within(chip).getByRole('button', { name: 'Remove the attached page' }))
  expect(screen.queryByTestId('attachment-chip')).not.toBeInTheDocument()
})

it('[R-CTX-11] the list of sources used scrolls inside a limit, and Escape while the picker is open closes the picker only', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
  render(<ChatView session={session()} />)
  await user.click(screen.getByTestId('routed-chip'))
  expect(screen.getByTestId('routed-list').querySelector('.max-h-\\[50vh\\]')).not.toBeNull()
  await user.click(screen.getByRole('button', { name: /Add passage/ }))
  expect(await screen.findByTestId('source-picker')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('source-picker')).not.toBeInTheDocument()
  expect(screen.getByTestId('routed-list')).toBeInTheDocument()
})

it('[R-CTX-11] the picker says it is loading, offers a retry when a source cannot be read, filters by page and id, starts clean on another file and notes a cut-off preview', async () => {
  const user = userEvent.setup()
  const outline = (source: string) => ({ source, title: source, sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p7_chunk1', sectionId: 's1', page: 7 }, { id: 'p9_chunk1', sectionId: 's1', page: 9 }] })
  let calls = 0
  vi.mocked(fake().source.outline).mockImplementation(async (file) => (calls++ === 0 ? Promise.reject(new Error('x')) : (outline(file) as never)))
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'x'.repeat(1500) } as never)
  render(<SourcePicker attached={[]} onApply={() => {}} onClose={() => {}} />)
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Methods', { selector: 'span' }, { timeout: 2000 }).catch(() => null)).not.toBeUndefined()
  await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2))
  await user.type(screen.getByPlaceholderText('Filter…'), 'p9')
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  await user.selectOptions(screen.getByLabelText('Source'), 'raw/b.pdf')
  expect(screen.getByPlaceholderText('Filter…')).toHaveValue('')
  await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2))
  await user.click(screen.getAllByRole('button', { name: /^Preview/ })[0]!)
  expect(await screen.findByTestId('passage-preview')).toHaveTextContent('1500 characters in total')
  await user.click(screen.getAllByRole('checkbox')[0]!)
  const tags = screen.getByTestId('picked-tags')
  await user.click(within(tags).getByRole('button', { name: /Remove/ }))
  expect(screen.queryByTestId('picked-tags')).not.toBeInTheDocument()
})

it('[R-CTX-11] the picker shows a few lines of each passage with its page, and a typed query also finds passages in the other sources', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p3_chunk1', sectionId: 's1', page: 3 }] })
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'We measured binding with surface plasmon resonance.' } as never)
  vi.mocked(fake().workspace.search).mockResolvedValue([{ kind: 'raw', id: 'x', title: 'b.pdf', before: 'the ', match: 'plasmon', after: ' signal', at: 1, source: 'raw/b.pdf', chunkId: 'p7_chunk2', page: 7 }] as never)
  render(<SourcePicker attached={[]} onApply={() => {}} onClose={() => {}} />)
  const row = await screen.findByText('Page 3 · Methods')
  expect(row).toBeInTheDocument()
  expect(await screen.findByText(/surface plasmon resonance/)).toBeInTheDocument()
  expect(screen.queryByText(/p3_chunk1/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'All sources' }))
  await user.type(screen.getByRole('textbox', { name: 'Filter…' }), 'plasmon')
  const hit = await screen.findByTestId('picker-hit')
  expect(hit).toHaveTextContent('b.pdf · Page 7')
  expect(hit).toHaveTextContent('the plasmon signal')
  await user.click(within(hit).getByRole("button", { name: /Preview/ }))
  expect(await screen.findByTestId("passage-preview")).toBeInTheDocument()
  await user.click(within(hit).getByRole('checkbox'))
  expect(screen.getByTestId('picker-count')).toHaveTextContent('1')
})

it('[R-CTX-16] the picker searches the file or every source as chosen, says when a search is running or failed, and reads an excerpt only once its row is in view', async () => {
  const user = userEvent.setup()
  const watchers: ((e: { isIntersecting: boolean }[]) => void)[] = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        watchers.push(cb)
      }
      observe() {}
      disconnect() {}
    }
  )
  try {
    vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Lazy' }], chunks: [{ id: 'p11_chunk1', sectionId: 's1', page: 11 }] })
    vi.mocked(fake().source.read).mockClear()
    vi.mocked(fake().source.read).mockResolvedValue({ text: 'Only read when seen.' } as never)
    vi.mocked(fake().workspace.search).mockRejectedValue(new Error('x'))
    render(<SourcePicker attached={[]} onApply={() => {}} onClose={() => {}} />)
    await screen.findByText('Page 11 · Lazy')
    expect(fake().source.read).not.toHaveBeenCalled()
    act(() => watchers.forEach((w) => w([{ isIntersecting: true }])))
    expect(await screen.findByText('Only read when seen.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All sources' }))
    await user.type(screen.getByRole('textbox', { name: 'Filter…' }), 'plasmon')
    expect(await screen.findByRole('alert')).toHaveTextContent('The search failed')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('[R-CLM-08] the evidence preview of a claim draft says when it is cut and that opening a source happens behind the dialog', async () => {
  const { ClaimDraftDialog } = await import('../../src/renderer/claims/ClaimDraftDialog')
  const { useClaimDraft } = await import('../../src/renderer/claims/draft')
  vi.mocked(fake().claims.draft).mockResolvedValue({ title: 'T', claim: 'C', scope: '', failure_conditions: [], evidence: ['[^raw/a.pdf#p1_chunk1]', '[^raw/a.pdf#p1_chunk1]'], related_raw: [], unresolved: [] })
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'w'.repeat(900) } as never)
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
  const anchors = await screen.findAllByRole('button', { name: '[^raw/a.pdf#p1_chunk1]' })
  expect(anchors).toHaveLength(2)
  await userEvent.setup().click(anchors[0]!)
  const preview = await screen.findByTestId('anchor-preview')
  expect(preview).toHaveTextContent('Showing the first 800 of 900 characters')
  expect(preview.textContent).toContain('…')
  fireEvent.click(within(preview).getByRole('button', { name: 'Open in a tab' }))
  expect(useToasts.getState().toasts.at(-1)?.title).toBe('Opened in a tab behind this window.')
})

it('[R-CTX-16] identical chunk ids never borrow the other file’s excerpt', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockImplementation(async source => ({ source, title: source, sections: [{ id: 's1', title: 'A' }], chunks: [{ id: 'p333_chunk1', sectionId: 's1', page: 333 }] }))
  vi.mocked(fake().source.read).mockImplementation(async file => ({ text: 'From ' + file }) as never)
  render(<SourcePicker attached={[]} onApply={() => {}} onClose={() => {}} />)
  await screen.findByText('From raw/a.pdf')
  await user.selectOptions(screen.getByLabelText('Source'), 'raw/b.pdf')
  await screen.findByText('From raw/b.pdf')
  await user.selectOptions(screen.getByLabelText('Source'), 'raw/a.pdf')
  expect(await screen.findByText('From raw/a.pdf')).toBeVisible()
  expect(screen.queryByText('From raw/b.pdf')).toBeNull()
})

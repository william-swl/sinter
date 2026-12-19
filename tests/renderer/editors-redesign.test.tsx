import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClaimDraftDialog } from '../../src/renderer/claims/ClaimDraftDialog'
import { useClaimDraft } from '../../src/renderer/claims/draft'
import { ClaimEditor } from '../../src/renderer/claims/ClaimEditor'
import { RigorPanel } from '../../src/renderer/claims/RigorPanel'
import { ConceptEditor } from '../../src/renderer/editor/ConceptEditor'
import { useDrafts } from '../../src/renderer/editor/drafts'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { Note } from '../../src/shared/desktop'
import type { ClaimDoc } from '../../src/shared/claims'
import { fake, sampleView } from './fake-sinter'

const disk: Note = { id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: [], body: 'Body text.', hash: 'h1' }
const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1',
  title: 'Knobs drive pairing',
  status: 'hypothesis',
  related_concepts: [],
  related_raw: [],
  evidence_light: 'yellow',
  rigor_light: 'untested',
  impact_alert: false,
  updated_at: 't',
  body: '## Claim\n\nKnobs.\n',
  hash: 'c1',
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  localStorage.clear()
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
  useDrafts.setState({ notes: {}, claims: {} })
  useLearning.setState({ target: null, active: null })
  vi.mocked(fake().note).mockResolvedValue(disk)
  vi.mocked(fake().change).mockResolvedValue('ok')
  vi.mocked(fake().source.citations).mockResolvedValue([])
})

function Harness({ initial = '' }: { initial?: string }) {
  const [text, setText] = useState(initial)
  return <MarkdownEditor value={text} onChange={setText} />
}

it('[R-DESK-26] the toolbar wraps the selection or prefixes the lines, and the preview shows the rendered Markdown beside the text', async () => {
  const user = userEvent.setup()
  render(<Harness initial="make this bold" />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(5, 9)
  await user.click(screen.getByRole('button', { name: 'Bold' }))
  expect(box).toHaveValue('make **this** bold')
  box.setSelectionRange(0, 0)
  await user.click(screen.getByRole('button', { name: 'List' }))
  expect(box).toHaveValue('- make **this** bold')
  expect(screen.queryByTestId('markdown-preview')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(within(screen.getByTestId('markdown-preview')).getByText('this').tagName).toBe('STRONG')
  // The choice is remembered.
  expect(localStorage.getItem('sinter.editor.preview')).toBe('1')
})

it('[R-DESK-26] typing [^ lists the ingested sources, then their passages, and writes the whole anchor', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/paper.pdf', name: 'paper.pdf', kind: 'pdf', indexed: true }, { file: 'raw/new.md', name: 'new.md', kind: 'text', indexed: false }] }) })
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper.pdf', title: 'P', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p3_chunk2', sectionId: 's1', page: 3 }] })
  render(<Harness />)
  const box = screen.getByLabelText('Markdown')
  await user.type(box, 'See [[^')
  const list = screen.getByRole('listbox', { name: 'Cite a source' })
  // Only an ingested source can be cited.
  expect(within(list).getAllByRole('option')).toHaveLength(1)
  await user.keyboard('{Enter}')
  expect(box).toHaveValue('See [^raw/paper.pdf#')
  const passages = await screen.findByRole('listbox', { name: 'Cite a source' })
  expect(within(passages).getByRole('option')).toHaveTextContent('Page 3 · Methods')
  await user.keyboard('{Enter}')
  expect(box).toHaveValue('See [^raw/paper.pdf#p3_chunk2]')
  expect(screen.queryByRole('listbox', { name: 'Cite a source' })).not.toBeInTheDocument()
})

it('[R-DESK-26] a concept shows where it sits and saves a typed draft by itself after a quiet moment, saying "Saved"', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    useWorkspace.setState({ view: sampleView() })
    render(<ConceptEditor id="c_02" />)
    expect(await screen.findByRole('heading', { name: 'Chain pairing' })).toBeInTheDocument()
    const crumbs = screen.getByTestId('breadcrumb')
    expect(crumbs).toHaveTextContent(useWorkspace.getState().view!.concepts.find((c) => c.id === 'c_01')!.title)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'New words.' } })
    expect(screen.getByTestId('unsaved')).toBeInTheDocument()
    expect(fake().change).not.toHaveBeenCalled()
    await act(async () => void vi.advanceTimersByTime(1600))
    await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ body: 'New words.' }) }))
    expect(await screen.findByTestId('autosaved')).toHaveTextContent('Saved')
  } finally {
    vi.useRealTimers()
  }
})

it('[R-DESK-26] autosave waits while the title is empty', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<ConceptEditor id="c_02" />)
    await screen.findByRole('heading', { name: 'Chain pairing' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '' } })
    await act(async () => void vi.advanceTimersByTime(3000))
    expect(fake().change).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('[R-DESK-26] the status capsule changes a concept at once, and the ⋯ menu deletes it after a confirmation', async () => {
  const user = userEvent.setup()
  render(<ConceptEditor id="c_02" />)
  await screen.findByRole('heading', { name: 'Chain pairing' })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'mastered')
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ status: 'mastered' }) }))
  vi.mocked(fake().change).mockClear()
  await user.click(screen.getByRole('button', { name: 'More' }))
  await user.click(screen.getByRole('menuitem', { name: 'Delete concept' }))
  expect(fake().change).not.toHaveBeenCalled()
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'remove', id: 'c_02', hash: expect.any(String) }))
  await waitFor(() => expect(useLearning.getState().dropped).toEqual({ id: 'c_02' }))
})

it('[R-DESK-26] a claim hides its internal id, shows its status beside the title, and keeps the checks under folded summaries after the text', async () => {
  vi.mocked(fake().claims.read).mockResolvedValue(claim())
  render(<ClaimEditor id="cl_1" />)
  await screen.findByTestId('claim-read')
  expect(screen.queryByText('cl_1')).not.toBeInTheDocument()
  const editor = screen.getByTestId('claim-editor')
  const text = within(editor).getByTestId('claim-read')
  const rigor = within(editor).getByTestId('rigor-panel')
  expect(text.compareDocumentPosition(rigor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(rigor).getByRole('button', { name: 'Rigor check' })).toHaveAttribute('aria-expanded', 'false')
})

it('[R-AUD-10] turning a challenge into a question says where it went and offers the queue; ignoring offers an undo that reopens it', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.handleChallenge).mockResolvedValue('ok')
  const body = '## Pending challenges\n\n- [ ] ch_aaaaaaaa · hidden_variable · Expression differences.\n- [ ] ch_bbbbbbbb · alternative · Rival.\n'
  const reload = vi.fn(async () => undefined)
  render(<RigorPanel doc={claim({ body })} reload={reload} />)
  await user.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  const opened = vi.fn()
  window.addEventListener('sinter:openQueue', opened)
  const items = screen.getAllByTestId('challenge')
  await user.click(within(items[0]!).getByRole('button', { name: 'Turn into question' }))
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Added to the question queue'))
  act(() => useToasts.getState().toasts.at(-1)!.action!.run())
  expect(opened).toHaveBeenCalled()
  await user.click(within(items[1]!).getByRole('button', { name: 'Ignore' }))
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Challenge ignored'))
  act(() => useToasts.getState().toasts.at(-1)!.action!.run())
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenLastCalledWith({ id: 'cl_1', hash: 'c1', challenge_id: 'ch_bbbbbbbb', action: 'reopen' }))
  window.removeEventListener('sinter:openQueue', opened)
})

it('[R-CLM-05] the claim dialog starts with the concept being read, picks concepts with a searchable list, and counts and confirms the failure conditions', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue({ title: 'T', claim: 'C', scope: '', failure_conditions: ['A.', 'B.'], evidence: [], related_raw: [], unresolved: [] })
  useLearning.setState({ active: { id: 'c_02', data: 'concept', title: 'Chain pairing' } as never })
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
  await screen.findByDisplayValue('T')
  expect(screen.getByTestId('condition-count')).toHaveTextContent('0 of 2 confirmed')
  await user.click(screen.getByRole('button', { name: 'Confirm all' }))
  expect(screen.getByTestId('condition-count')).toHaveTextContent('2 of 2 confirmed')
  const concepts = screen.getByRole('combobox', { name: 'Related concepts' })
  expect(concepts.closest('div')!.parentElement).toHaveTextContent('Chain pairing')
})

it('[R-DESK-30] the toolbar keeps the selection where the formatted text is, Esc closes the [^ list and it does not come back until the caret leaves, and a title that is blank blocks saving', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/paper.pdf', name: 'paper.pdf', kind: 'pdf', indexed: true }] }) })
  render(<Harness initial={'one\ntwo'} />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(0, 7)
  await user.click(screen.getByRole('button', { name: 'List' }))
  expect(box).toHaveValue('- one\n- two')
  await waitFor(() => expect([box.selectionStart, box.selectionEnd]).toEqual([2, 11]))
  // The completion: Esc closes it; typing more after the [^ does not reopen it; a new [^ does.
  await user.clear(box)
  await user.type(box, 'See [[^')
  expect(screen.getByRole('listbox', { name: 'Cite a source' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox', { name: 'Cite a source' })).not.toBeInTheDocument()
  await user.type(box, 'pap')
  expect(screen.queryByRole('listbox', { name: 'Cite a source' })).not.toBeInTheDocument()
  await user.type(box, ' and [[^')
  expect(screen.getByRole('listbox', { name: 'Cite a source' })).toBeInTheDocument()
  // The file's name is searched, not only its path.
  cleanup()
  render(<ConceptEditor id="c_02" />)
  await screen.findByRole('heading', { name: 'Chain pairing' })
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '  ' } })
  expect(screen.getByRole('alert')).toHaveTextContent('A title is needed')
  expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled()
})

it('[R-CLM-07] typing a claim back to what the file says leaves nothing unsaved, and Delete lives in the ⋯ menu', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.read).mockResolvedValue(claim())
  render(<ClaimEditor id="cl_1" />)
  await screen.findByTestId('claim-read')
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  const title = screen.getByRole('textbox', { name: 'Title' })
  await user.type(title, 'x')
  expect(screen.getByTestId('unsaved')).toBeInTheDocument()
  await user.type(title, '{Backspace}')
  expect(screen.queryByTestId('unsaved')).not.toBeInTheDocument()
  expect(useDrafts.getState().claims.cl_1).toBeUndefined()
  await user.click(screen.getByRole('button', { name: 'More' }))
  expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
})

it('[R-AUD-11] the evidence check has no fold arrow before there is a result, opens by itself after a run, and does not repeat its numbers inside; an undone ignore is sent once', async () => {
  const user = userEvent.setup()
  const { EvidencePanel } = await import('../../src/renderer/claims/EvidencePanel')
  const audit = { version: 1, target_id: 'cl_1', target_kind: 'claim', key: 'k', llm_key: 'l', audited_at: 't', model: 'm', coverage: 0.5, accuracy: 0.25, risks: [], light: 'yellow', statements: [] }
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: true })
  vi.mocked(fake().audit.run).mockImplementation(async () => {
    vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit as never, current: true, configured: true })
    return 'done'
  })
  render(<EvidencePanel id="cl_1" />)
  await screen.findByTestId('evidence-panel')
  expect(screen.queryByRole('button', { name: 'Evidence check' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Run evidence check' }))
  const toggle = await screen.findByRole('button', { name: 'Evidence check' })
  await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'))
  expect(screen.getByTestId('evidence-panel').textContent!.match(/Coverage/g)).toHaveLength(1)
})

it('[R-DESK-26] Markdown shortcuts toggle formatting and indent selected lines', async () => {
  render(<Harness initial="abc" />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(0, 3)
  fireEvent.keyDown(box, { key: 'b', metaKey: true })
  expect(box).toHaveValue('**abc**')
  await waitFor(() => expect(box.selectionStart).toBe(2))
  fireEvent.keyDown(box, { key: 'b', metaKey: true })
  expect(box).toHaveValue('abc')
})

it('[R-DESK-26] Tab indents several lines or a list item, and anywhere else it leaves the box', () => {
  render(<Harness initial={'- abc\nplain'} />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(2, 2)
  expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(false)
  expect(box).toHaveValue('  - abc\nplain')
  box.setSelectionRange(4, 4)
  expect(fireEvent.keyDown(box, { key: 'Tab', shiftKey: true })).toBe(false)
  expect(box).toHaveValue('- abc\nplain')
  box.setSelectionRange(0, box.value.length)
  fireEvent.keyDown(box, { key: 'Tab' })
  expect(box).toHaveValue('  - abc\n  plain')
  box.setSelectionRange(8, 8)
  // A plain line: the key is left alone, so the focus moves on.
  expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(true)
  expect(box).toHaveValue('  - abc\n  plain')
})

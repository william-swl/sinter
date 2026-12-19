import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { RigorPanel } from '../../src/renderer/claims/RigorPanel'
import { ClaimDraftDialog } from '../../src/renderer/claims/ClaimDraftDialog'
import { useClaimDraft } from '../../src/renderer/claims/draft'
import { ConceptEditor, DraftPrompt } from '../../src/renderer/editor/ConceptEditor'
import { guard, useDrafts } from '../../src/renderer/editor/drafts'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { QueueView } from '../../src/renderer/queue/QueueView'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { Note } from '../../src/shared/desktop'
import type { ClaimDoc, ClaimDraft } from '../../src/shared/claims'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const disk: Note = { id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: [], body: 'Body', hash: 'h1' }

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
  useDrafts.setState({ notes: {}, claims: {}, confirm: undefined, focus: undefined })
  useLearning.setState({ target: null, active: null })
  vi.mocked(fake().note).mockResolvedValue(disk)
  vi.mocked(fake().change).mockResolvedValue('ok')
  vi.mocked(fake().source.citations).mockResolvedValue([])
})

it('[R-DESK-07] the leave prompt says a missing title is a missing title, drops what was already saved from its list, and "Go to tab" opens it for editing with the cursor in the title', async () => {
  const user = userEvent.setup()
  useDrafts.setState({ notes: { c_02: { ...disk, body: 'edited' }, c_03: { ...disk, id: 'c_03', title: '  ', body: 'nameless' } } })
  render(<><DraftPrompt /><ConceptEditor id="c_03" /></>)
  vi.mocked(fake().note).mockResolvedValue({ ...disk, id: 'c_03', title: 'Old' })
  let answer: boolean | undefined
  void guard().then((ok) => (answer = ok))
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  const alert = await screen.findByText(/has no title/)
  expect(alert).toBeInTheDocument()
  // The one that was saved is no longer listed.
  expect(fake().change).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('dialog').textContent).not.toMatch(/Chain pairing/)
  await user.click(screen.getByRole('button', { name: 'Go to tab' }))
  await waitFor(() => expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveFocus())
  expect(answer).toBe(false)
})

it('[R-DESK-06] reading a concept with no title: Save is still pressable (it explains and opens the editor), and the status menu is not for a concept that is gone', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().note).mockRejectedValue(new Error('gone'))
  useDrafts.setState({ notes: { c_02: { ...disk, title: '', body: 'x' } } })
  render(<ConceptEditor id="c_02" />)
  await user.click(await screen.findByRole('button', { name: 'Read' }))
  expect(screen.getByRole('combobox', { name: 'Status' })).toBeDisabled()
  expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled()
})

it('[R-DESK-06] with a title missing, Save in reading mode shows what is needed instead of being greyed out', async () => {
  const user = userEvent.setup()
  useDrafts.setState({ notes: { c_02: { ...disk, title: '', body: 'x' } } })
  render(<ConceptEditor id="c_02" />)
  await user.click(await screen.findByRole('button', { name: 'Read' }))
  const save = screen.getByRole('button', { name: /^Save/ })
  expect(save).toBeEnabled()
  await user.click(save)
  expect(useToasts.getState().toasts.at(-1)?.title).toBe('Title required')
  await waitFor(() => expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveFocus())
})

function Harness({ initial = '' }: { initial?: string }) {
  const [text, setText] = useState(initial)
  return <MarkdownEditor value={text} onChange={setText} />
}

it('[R-DESK-26] a second Bold on a selection that already includes its ** takes them off', async () => {
  const user = userEvent.setup()
  render(<Harness initial="a **bold** b" />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(2, 10)
  await user.click(screen.getByRole('button', { name: 'Bold' }))
  expect(box).toHaveValue('a bold b')
})

it('[R-DESK-26] a source whose contents could not be read says so and can be tried again', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf', indexed: true }] }) })
  vi.mocked(fake().source.outline).mockRejectedValueOnce(new Error('x')).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
  render(<Harness />)
  const box = screen.getByLabelText('Markdown')
  await user.click(box)
  await user.type(box, '[[^raw/a.pdf#')
  const failed = await screen.findByText('Could not read this source.')
  expect(failed).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('option', { name: /Methods/ })).toBeInTheDocument()
})

const draft = (over: Partial<ClaimDraft> = {}): ClaimDraft => ({ title: 'T', claim: 'C', scope: '', failure_conditions: [], evidence: [], unresolved: [], ...over }) as ClaimDraft

it('[R-CLM-05] a missing title or claim is flagged under its own box, and Enter in the new-condition box adds only the condition', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue(draft({ title: '', claim: '' }))
  vi.mocked(fake().claims.create).mockResolvedValue({ status: 'ok', id: 'cl_9' } as never)
  useClaimDraft.getState().open({ origin: 'reply', text: 'x' })
  render(<ClaimDraftDialog />)
  const title = await screen.findByRole('textbox', { name: /^Title/ })
  expect(title).toHaveAttribute('aria-invalid', 'true')
  expect(title.closest('label')!.querySelector('[role=alert]')).toHaveTextContent('Title required')
  await user.type(title, 'Knobs')
  await user.type(screen.getByRole('textbox', { name: /^Claim wording/ }), 'Knobs pair')
  const cond = screen.getByLabelText('Add a failure condition…')
  await user.type(cond, 'Never holds{Enter}')
  expect(fake().claims.create).not.toHaveBeenCalled()
  expect(screen.getAllByTestId('custom-condition')).toHaveLength(1)
  await user.type(cond, 'second')
  await user.keyboard('{Meta>}{Enter}{/Meta}')
  // ⌘Enter creates once, with the text still in the box counted in; it did not also add it as a row first.
  await waitFor(() => expect(fake().claims.create).toHaveBeenCalledTimes(1))
  expect(vi.mocked(fake().claims.create).mock.calls[0]![0]).toMatchObject({ failure_conditions: ['Never holds', 'second'] })
})

const audit = { light: 'green', coverage: 1, accuracy: 1, risks: [], statements: [], at: 't' } as never

it('[R-AUD-02] when reading the result back fails after a check, an error bar with Retry shows over the old result and nothing is expanded', async () => {
  vi.mocked(fake().audit.status).mockResolvedValueOnce({ audit, current: true, configured: true })
  vi.mocked(fake().audit.run).mockResolvedValue('done' as never)
  render(<EvidencePanel id="cl_1" />)
  await screen.findByTestId('lamp-evidence')
  vi.mocked(fake().audit.status).mockRejectedValueOnce(new Error('x'))
  await userEvent.click(screen.getByRole('button', { name: 'Run evidence check' }))
  expect(await screen.findByTestId('audit-load-failed')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Evidence check' })).toHaveAttribute('aria-expanded', 'false')
  vi.mocked(fake().audit.status).mockResolvedValue({ audit, current: true, configured: true })
  await userEvent.click(within(screen.getByTestId('audit-load-failed')).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByTestId('audit-load-failed')).toBeNull())
})

const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1', title: 'Knobs', status: 'hypothesis', related_concepts: [], related_raw: [], evidence_light: 'green', rigor_light: 'challenged', impact_alert: false, updated_at: 't', hash: 'h1',
  body: '## Claim\n\nA.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · hidden_variable · Expression differences. — rebuttal: Different isotype.\n- [a] ch_bbbbbbbb · counterexample · No knobs. — rebuttal: Old reason.\n',
  ...over
})

it('[R-AUD-06] a reopened challenge shows its earlier rebuttal as the last one and offers it again when archiving', async () => {
  const user = userEvent.setup()
  render(<RigorPanel doc={claim()} reload={async () => undefined} />)
  await user.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  expect(screen.getByTestId('challenge')).toHaveTextContent('Last rebuttal: Different isotype.')
  await user.click(screen.getByRole('button', { name: 'Archive rebuttal' }))
  expect(screen.getByRole('textbox', { name: 'Write a short rebuttal' })).toHaveValue('Different isotype.')
})

it('[R-AUD-06] reopening a challenge of a claim marked verified asks first', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.handleChallenge).mockResolvedValue('ok')
  render(<RigorPanel doc={claim({ rigor_light: 'verified', body: '## Pending challenges\n\n- [a] ch_bbbbbbbb · counterexample · No knobs. — rebuttal: Old.\n' })} reload={async () => undefined} />)
  await user.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: 'Show 1 decided' }))
  await user.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(screen.getByTestId('reopen-confirm')).toBeInTheDocument()
  expect(fake().claims.handleChallenge).not.toHaveBeenCalled()
  await user.click(within(screen.getByTestId('reopen-confirm')).getByRole('button', { name: 'Reopen' }))
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenCalledWith(expect.objectContaining({ action: 'reopen' })))
})

it('[R-Q-10] while a question is being reworded, its card cannot be archived or moved under another concept', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [QueueItemSchema.parse({ id: 'q_m', question: 'Mine', source: 'manual', status: 'open', created_at: '2026-12-13', parent_concept_id: null })] })
  render(<QueueView />)
  const card = screen.getAllByRole('article')[0]!
  await user.click(within(card).getByRole('button', { name: 'More actions' }))
  await user.click(within(card).getByRole('menuitem', { name: 'Edit' }))
  // Everything that would change the card is out of reach while its text is being edited: the menu (archive, move) and the pin.
  expect(within(card).getByRole('button', { name: 'More actions' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: /^Pin/ })).toBeDisabled()
})

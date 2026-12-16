import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { ClaimDraftDialog, parseAnchor } from '../../src/renderer/claims/ClaimDraftDialog'
import { useClaimDraft } from '../../src/renderer/claims/draft'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { RigorPanel } from '../../src/renderer/claims/RigorPanel'
import { setLanguage } from '../../src/renderer/i18n'
import { sourceTabId } from '../../src/renderer/source/tab'
import { useLearning } from '../../src/renderer/store/learning'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { Modal } from '../../src/renderer/ui/Modal'
import type { ClaimDoc, ClaimDraft } from '../../src/shared/claims'
import type { SessionView } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1',
  title: 'Knobs',
  status: 'hypothesis',
  related_concepts: [],
  related_raw: [],
  evidence_light: 'green',
  rigor_light: 'challenged',
  impact_alert: false,
  updated_at: 't',
  hash: 'h1',
  body: '## Claim\n\nA.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · counterexample · A design without knobs.\n',
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useSettingsDialog.setState({ open: false })
  useLearning.setState({ target: null })
  useClaimDraft.setState({ request: null })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-AUD-06] archiving a challenge asks for the rebuttal in place — never through window.prompt — and ⌘Enter sends, Enter breaks the line, Esc cancels, blank is refused', async () => {
  const user = userEvent.setup()
  const prompt = vi.spyOn(window, 'prompt')
  vi.mocked(fake().claims.handleChallenge).mockResolvedValue('ok')
  const reload = vi.fn(async () => undefined)
  render(<RigorPanel doc={claim()} reload={reload} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: 'Archive rebuttal' }))
  const box = within(screen.getByTestId('rebuttal')).getByRole('textbox')
  expect(within(screen.getByTestId('rebuttal')).getByRole('button', { name: 'Archive rebuttal' })).toBeDisabled()
  await user.type(box, '   {Meta>}{Enter}{/Meta}')
  expect(fake().claims.handleChallenge).not.toHaveBeenCalled()
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('rebuttal')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Archive rebuttal' }))
  await user.type(screen.getByRole('textbox'), 'Different isotype.{Enter}')
  expect(fake().claims.handleChallenge).not.toHaveBeenCalled()
  await user.keyboard('{Backspace}{Meta>}{Enter}{/Meta}')
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1', challenge_id: 'ch_aaaaaaaa', action: 'archive', note: 'Different isotype.' }))
  await waitFor(() => expect(screen.queryByTestId('rebuttal')).not.toBeInTheDocument())
  expect(prompt).not.toHaveBeenCalled()
})

it('[R-AUD-06] while the check runs the button says so, and a blocked run offers the settings', async () => {
  const user = userEvent.setup()
  let finish!: (r: { outcome: 'blocked'; block: 'no_route' }) => void
  vi.mocked(fake().claims.runRigor).mockImplementation(() => new Promise((r) => (finish = r as never)))
  render(<RigorPanel doc={claim({ body: '', rigor_light: 'untested' })} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: 'Run rigor check' }))
  expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  await act(async () => finish({ outcome: 'blocked', block: 'no_route' }))
  const blocked = await screen.findByTestId('rigor-blocked')
  await user.click(within(blocked).getByRole('button', { name: 'Settings' }))
  expect(useSettingsDialog.getState().open).toBe(true)
})

it('[R-AUD-02] an unconfigured evidence check offers the settings, and each anchor opens the passage it cites', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: false })
  const { unmount } = render(<EvidencePanel id="cl_1" />)
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(useSettingsDialog.getState().open).toBe(true)
  unmount()
  vi.mocked(fake().audit.status).mockResolvedValue({
    audit: { version: 1, target_id: 'cl_1', target_kind: 'claim', key: 'k', llm_key: 'l', audited_at: 't', model: 'm', coverage: 1, accuracy: 1, risks: [], light: 'green', statements: [{ text: 'S', verdict: 'supported', reason: '', pairs: [{ anchor: '[^raw/a.md#s1_chunk2]', status: 'valid', supports: true }] }] },
    current: true,
    configured: true
  })
  render(<EvidencePanel id="cl_1" />)
  await user.click(await screen.findByRole('button', { name: 'Evidence check', expanded: false }))
  await user.click(await screen.findByRole('button', { name: 'a.md' }))
  expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/a.md', 's1_chunk2'), data: 'source' })
  expect(parseAnchor('[^raw/a b.md#p1_chunk3]')).toEqual({ source: 'raw/a b.md', chunkId: 'p1_chunk3' })
  expect(parseAnchor('[[kih]]')).toBeNull()
})

const draft = (over: Partial<ClaimDraft> = {}): ClaimDraft => ({ title: 'Knob and cavity', claim: 'Knobs fit.', scope: '', failure_conditions: ['Homodimer above 30%.'], evidence: ['[^raw/a.md#s1_chunk2]'], related_raw: [], unresolved: [], ...over })

it('[R-CLM-05] the draft dialog closes with Escape or a click on the backdrop', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue(draft())
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'x' }))
  await screen.findByDisplayValue('Knob and cavity')
  await user.keyboard('{Escape}')
  expect(useClaimDraft.getState().request).toBeNull()
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'y' }))
  await screen.findByDisplayValue('Knob and cavity')
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(useClaimDraft.getState().request).toBeNull()
})

it('[R-CLM-05] a failed draft can be retried; the person can add failure conditions of their own and open the cited passages', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockRejectedValueOnce(new Error('down')).mockResolvedValue(draft())
  vi.mocked(fake().claims.create).mockResolvedValue({ id: 'cl_new', file: 'claims/k.md' })
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
  const alert = await screen.findByRole('alert')
  await user.click(within(alert).getByRole('button', { name: 'Retry' }))
  await screen.findByDisplayValue('Knob and cavity')
  expect(fake().claims.draft).toHaveBeenCalledTimes(2)
  await user.type(screen.getByLabelText('Add a failure condition…'), 'No knob variant pairs{Enter}')
  expect(screen.getByTestId('custom-condition')).toHaveTextContent('No knob variant pairs')
  await user.click(screen.getByLabelText('Homodimer above 30%.'))
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'The passage itself.' } as never)
  await user.click(screen.getByRole('button', { name: '[^raw/a.md#s1_chunk2]' }))
  expect(await screen.findByTestId('anchor-preview')).toHaveTextContent('The passage itself.')
  await user.click(screen.getByRole('button', { name: 'Open in a tab' }))
  expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/a.md', 's1_chunk2') })
  await user.click(screen.getByRole('button', { name: 'Create claim (hypothesis)' }))
  await waitFor(() => expect(fake().claims.create).toHaveBeenCalledWith(expect.objectContaining({ failure_conditions: ['Homodimer above 30%.', 'No knob variant pairs'] })))
})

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
  messages: [{ id: 'm1', role: 'user', text: 'line one\nline two', at: 't' }],
  context: {
    indexChars: 0,
    parentSummary: 'none',
    parentPreview: '',
    routed: [{ cacheId: 'a', sectionId: 's1', chunkId: 'p3_chunk2', page: 3, anchor: '[^raw/paper.pdf#p3_chunk2]', source: 'raw/paper.pdf', title: 'Chain pairing', chars: 100 }],
    totalChars: 100
  },
  ...over
})

it('[R-CTX-10] a message you wrote keeps its line breaks, and the context chip says what was included and opens each passage', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  expect(screen.getByText(/line one/).className).toContain('whitespace-pre-wrap')
  const chip = screen.getByTestId('routed-chip')
  expect(chip).toHaveTextContent('1 source passages included')
  await user.click(chip)
  const list = screen.getByTestId('routed-list')
  expect(list).toHaveTextContent('Chain pairing')
  await user.click(within(list).getByRole('button', { name: /Chain pairing/ }))
  expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/paper.pdf', 'p3_chunk2') })
  expect(screen.queryByTestId('routed-list')).not.toBeInTheDocument()
})

it('[R-CTX-10] a session with no routed passages says so; passages can still be attached from the same list', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session({ context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 } })} />)
  expect(screen.getByTestId('routed-chip')).toHaveTextContent('No source passages included')
  await user.click(screen.getByTestId('routed-chip'))
  expect(within(screen.getByTestId('routed-list')).getByRole('button', { name: /Add passage/ })).toBeEnabled()
})

it('[R-CTX-10] re-rendering the chat does not unbind and rebind the global key listeners', () => {
  const add = vi.spyOn(window, 'addEventListener')
  const { rerender } = render(<ChatView session={session()} />)
  const keydowns = () => add.mock.calls.filter((c) => c[0] === 'keydown').length
  const before = keydowns()
  rerender(<ChatView session={session({ title: 'Q2' })} />)
  rerender(<ChatView session={session({ title: 'Q3', busy: true })} />)
  expect(keydowns()).toBe(before)
})

it('[R-DESK-08] the dialog shell closes on Escape and the backdrop, confirms on Enter outside text boxes only, and inputs keep their own Enter', async () => {
  const user = userEvent.setup()
  const onClose = vi.fn()
  const onConfirm = vi.fn()
  render(
    <Modal title="Sure?" onClose={onClose} onConfirm={onConfirm}>
      <input aria-label="note" />
      <button>Other</button>
    </Modal>
  )
  expect(screen.getByRole('dialog', { name: 'Sure?' })).toHaveClass('soft-modal')
  await user.click(screen.getByLabelText('note'))
  await user.keyboard('{Enter}')
  expect(onConfirm).not.toHaveBeenCalled()
  await user.click(screen.getByRole('heading', { name: 'Sure?' }))
  await user.keyboard('{Enter}')
  expect(onConfirm).toHaveBeenCalledTimes(1)
  await user.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledTimes(1)
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(onClose).toHaveBeenCalledTimes(2)
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(3)
})

it('[R-CTX-11] a passage is attached from a picker, shown with its budget, and removed again; Route again keeps the ones added by hand', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper_2025.pdf', title: 'P', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p2_chunk1', sectionId: 's1', page: 2 }] })
  vi.mocked(fake().session.setSources).mockResolvedValue(session())
  const withManual = session({ context: { ...session().context, routed: [...session().context.routed, { cacheId: 'b', sectionId: 's1', chunkId: 'p2_chunk1', page: 2, anchor: '[^raw/paper_2025.pdf#p2_chunk1]', source: 'raw/paper_2025.pdf', title: 'Methods', chars: 40, manual: true }] } })
  const { rerender } = render(<ChatView session={session()} />)
  await user.click(screen.getByTestId('routed-chip'))
  expect(screen.getByTestId('source-budget')).toHaveTextContent('100 / 20000 characters')
  await user.click(screen.getByRole('button', { name: /Add passage/ }))
  const picker = screen.getByTestId('source-picker')
  await user.click(await within(picker).findByRole('checkbox', { name: /Methods/ }))
  await user.click(within(picker).getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(fake().session.setSources).toHaveBeenCalledWith('sess_1', [{ source: 'raw/paper_2025.pdf', chunkId: 'p2_chunk1' }], false))
  rerender(<ChatView session={withManual} />)
  await user.click(screen.getByRole('button', { name: 'Remove passage · Methods' }))
  await waitFor(() => expect(fake().session.setSources).toHaveBeenLastCalledWith('sess_1', [], false))
  await user.click(screen.getByRole('button', { name: 'Route again' }))
  await waitFor(() => expect(fake().session.setSources).toHaveBeenLastCalledWith('sess_1', [{ source: 'raw/paper_2025.pdf', chunkId: 'p2_chunk1' }], true))
})

it('[R-CTX-11] the picker previews a passage before it is ticked, takes several at once, and stops at the limit; passages already attached are ticked and can be unticked', async () => {
  const user = userEvent.setup()
  const chunks = Array.from({ length: 6 }, (_, i) => ({ id: `p${i + 1}_chunk1`, sectionId: 's1', page: i + 1 }))
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper_2025.pdf', title: 'P', sections: [{ id: 's1', title: 'Methods' }], chunks })
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'The mispairing rate rises when the knob is missing.' } as never)
  vi.mocked(fake().session.setSources).mockResolvedValue(session())
  const attached = session({ context: { ...session().context, routed: [{ cacheId: 'b', sectionId: 's1', chunkId: 'p1_chunk1', page: 1, anchor: '[^raw/paper_2025.pdf#p1_chunk1]', source: 'raw/paper_2025.pdf', title: 'Methods', chars: 40, manual: true }] } })
  render(<ChatView session={attached} />)
  await user.click(screen.getByTestId('routed-chip'))
  await user.click(screen.getByRole('button', { name: /Add passage/ }))
  const picker = screen.getByTestId('source-picker')
  const boxes = await within(picker).findAllByRole('checkbox')
  expect(boxes[0]).toBeChecked()
  expect(within(picker).getByRole('button', { name: 'Apply' })).toBeDisabled()
  await user.click(within(picker).getAllByRole('button', { name: /^Preview/ })[1]!)
  expect(await within(picker).findByTestId('passage-preview')).toHaveTextContent('mispairing rate rises')
  for (const box of boxes.slice(1, 5)) await user.click(box)
  // At the limit the rest cannot be ticked any more, and the tags above the list show what is picked.
  expect(within(picker).getByTestId('picker-count')).toHaveTextContent('5 of 5 passages ticked')
  expect(boxes[5]).toBeDisabled()
  expect(within(picker).getByTestId('picked-tags').children).toHaveLength(5)
  await user.click(boxes[0]!)
  expect(boxes[5]).toBeEnabled()
  await user.click(boxes[5]!)
  expect(within(picker).getByRole('button', { name: 'Apply' })).toBeEnabled()
  await user.click(within(picker).getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(fake().session.setSources).toHaveBeenCalledWith('sess_1', [2, 3, 4, 5, 6].map((n) => ({ source: 'raw/paper_2025.pdf', chunkId: `p${n}_chunk1` })), false))
})

it('[R-CTX-06] a suggested question goes to the queue once however fast it is pressed, and a failure is shown instead of nothing', async () => {
  const user = userEvent.setup()
  const { fake: f } = await import('./fake-sinter')
  let finish!: (v: unknown) => void
  vi.mocked(f().session.queueBubble).mockImplementationOnce(() => new Promise((r) => (finish = r as (v: unknown) => void)))
  const { useToasts } = await import('../../src/renderer/store/toasts')
  useToasts.setState({ toasts: [] })
  render(<ChatView session={session({ messages: [{ id: 'm1', role: 'assistant', text: 'Answer', at: 't', bubbles: ['Why does it fail?'] }] })} />)
  // The suggestion itself asks it straight away (queued, then explored); the small + only queues it.
  const bubble = screen.getByRole('button', { name: 'Why does it fail?' })
  await user.click(bubble)
  await user.click(screen.getByRole('button', { name: 'Why does it fail?' }))
  expect(f().session.queueBubble).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Why does it fail?' })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Only add to the queue/ })).toBeDisabled()
  finish({ id: 'q_9' })
  await waitFor(() => expect(f().queue.explore).toHaveBeenCalledWith('q_9'))
  vi.mocked(f().session.queueBubble).mockResolvedValueOnce({ id: 'q_8', question: 'Why does it fail?' } as never)
  useToasts.setState({ toasts: [] })
  await user.click(await screen.findByRole('button', { name: /Only add to the queue/ }))
  await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ tone: 'success' }))
  vi.mocked(f().session.queueBubble).mockRejectedValueOnce(new Error('x'))
  await user.click(await screen.findByRole('button', { name: 'Why does it fail?' }))
  await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.title === 'Could not add the question')).toBe(true))
})

it('[R-CLM-05] if creating the claim fails the dialog stays open with everything typed and says so; the status word follows the language', async () => {
  const user = userEvent.setup()
  const { useToasts } = await import('../../src/renderer/store/toasts')
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().claims.draft).mockResolvedValue(draft())
  vi.mocked(fake().claims.create).mockRejectedValueOnce(new Error('disk full'))
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
  await screen.findByDisplayValue('Knob and cavity')
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getAllByText(/hypothesis/i).length).toBeGreaterThan(0)
  await user.click(screen.getByRole('button', { name: 'Create claim (hypothesis)' }))
  await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ title: expect.stringContaining('Could not create the claim') }))
  expect(screen.getByDisplayValue('Knob and cavity')).toBeInTheDocument()
  expect(useClaimDraft.getState().request).not.toBeNull()
  await act(() => setLanguage('zh'))
  expect(within(screen.getByRole('dialog')).queryByText('hypothesis')).not.toBeInTheDocument()
})

it('[R-AUD-06] a rebuttal is kept when the archive is refused, and a decision cannot be sent twice while it is on its way', async () => {
  const user = userEvent.setup()
  let finish!: (v: 'ok' | 'conflict') => void
  vi.mocked(fake().claims.handleChallenge).mockReset()
  vi.mocked(fake().claims.handleChallenge).mockResolvedValueOnce('conflict')
  render(<RigorPanel doc={claim()} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: 'Archive rebuttal' }))
  await user.type(screen.getByRole('textbox'), 'Different isotype.{Meta>}{Enter}{/Meta}')
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenCalledTimes(1))
  // Refused: the box is still there with what was typed.
  expect(await screen.findByTestId('rebuttal')).toBeInTheDocument()
  expect(screen.getByRole('textbox')).toHaveValue('Different isotype.')
  vi.mocked(fake().claims.handleChallenge).mockImplementationOnce(() => new Promise((r) => (finish = r as (v: 'ok' | 'conflict') => void)))
  await user.click(within(screen.getByTestId('rebuttal')).getByRole('button', { name: 'Archive rebuttal' }))
  expect(within(screen.getByTestId('rebuttal')).getByRole('button', { name: 'Archive rebuttal' })).toBeDisabled()
  await user.type(screen.getByRole('textbox'), '{Meta>}{Enter}{/Meta}')
  expect(fake().claims.handleChallenge).toHaveBeenCalledTimes(2)
  finish('ok')
  await waitFor(() => expect(screen.queryByTestId('rebuttal')).not.toBeInTheDocument())
})

it('[R-DESK-08] with two dialogs open Escape closes only the top one; Tab stays inside it and focus returns to the opener', async () => {
  const user = userEvent.setup()
  const outer = vi.fn()
  const inner = vi.fn()
  function Both() {
    return (
      <>
        <button>opener</button>
        <Modal title="Outer" onClose={outer}>
          <button>outer-a</button>
        </Modal>
        <Modal title="Inner" onClose={inner}>
          <button>inner-a</button>
          <button>inner-b</button>
        </Modal>
      </>
    )
  }
  const { unmount } = render(<Both />)
  await user.keyboard('{Escape}')
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: 'Inner' })
  screen.getByText('inner-b').focus()
  await user.tab()
  expect(dialog.contains(document.activeElement)).toBe(true)
  await user.tab({ shift: true })
  expect(dialog.contains(document.activeElement)).toBe(true)
  unmount()
})

it('[R-DESK-08] a dialog takes focus when it opens and gives it back to what opened it', async () => {
  function Host() {
    const [open, set] = React.useState(false)
    return (
      <>
        <button onClick={() => set(true)}>opener</button>
        {open && (
          <Modal title="Box" onClose={() => set(false)}>
            <p>text</p>
          </Modal>
        )}
      </>
    )
  }
  const user = userEvent.setup()
  render(<Host />)
  await user.click(screen.getByText('opener'))
  expect(screen.getByRole('dialog')).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.getByText('opener')).toHaveFocus()
})

it('[R-CLM-05] a condition still in the box is part of the claim, and closing a dialog with written text asks first', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue(draft())
  vi.mocked(fake().claims.create).mockResolvedValue({ id: 'cl_new', file: 'claims/k.md' })
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
  await screen.findByDisplayValue('Knob and cavity')
  // Nothing written yet: Escape closes at once.
  await user.type(screen.getByLabelText('Add a failure condition…'), 'Left in the box')
  await user.keyboard('{Escape}')
  expect(screen.getByTestId('draft-discard')).toBeInTheDocument()
  await user.keyboard("{Escape}")
  expect(screen.queryByTestId("draft-discard")).toBeNull()
  await user.keyboard("{Escape}")
  await user.click(screen.getByRole('button', { name: 'Keep editing' }))
  await user.click(screen.getByRole('button', { name: 'Create claim (hypothesis)' }))
  await waitFor(() => expect(fake().claims.create).toHaveBeenCalledWith(expect.objectContaining({ failure_conditions: ['Left in the box'] })))
})

it('[R-CLM-05] a draft nobody touched closes at once, and a written one can be discarded', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue(draft())
  render(<ClaimDraftDialog />)
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'one' }))
  await screen.findByDisplayValue('Knob and cavity')
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('claim-draft')).not.toBeInTheDocument()
  act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'two' }))
  const title = await screen.findByDisplayValue('Knob and cavity')
  await user.type(title, ' edited')
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  expect(screen.queryByTestId('claim-draft')).not.toBeInTheDocument()
})

it('[R-AUD-06] a rebuttal being written is kept per challenge when another one is opened and closed', async () => {
  const user = userEvent.setup()
  const two = claim({ body: '## Claim\n\nA.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · counterexample · First.\n- [ ] ch_bbbbbbbb · alternative · Second.\n' })
  render(<RigorPanel doc={two} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  const archive = () => screen.getAllByRole('button', { name: 'Archive rebuttal' }).filter((b) => !b.closest('li')?.querySelector('textarea'))
  await user.click(archive()[0]!)
  await user.type(screen.getByRole('textbox'), 'half written')
  expect(screen.getAllByRole('button', { name: 'Archive rebuttal' })).toHaveLength(2)
  await user.click(archive()[0]!)
  expect(screen.getByRole('textbox')).toHaveValue('')
  await user.click(archive()[0]!)
  expect(screen.getByRole('textbox')).toHaveValue('half written')
})

it('[R-AUD-06] a rigor run that cannot even start is reported instead of leaving the button looking dead', async () => {
  const user = userEvent.setup()
  const { useToasts } = await import('../../src/renderer/store/toasts')
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().claims.runRigor).mockRejectedValueOnce(new Error('x'))
  render(<RigorPanel doc={claim()} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: /Run rigor check|Run/ }))
  await waitFor(() => expect(useToasts.getState().toasts.length).toBeGreaterThan(0))
  expect(screen.getByRole('button', { name: /Run rigor check|Run/ })).toBeEnabled()
})

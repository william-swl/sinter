import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { QueueView } from '../../src/renderer/queue/QueueView'
import { Toasts } from '../../src/renderer/shell/Toasts'
import { useLearning } from '../../src/renderer/store/learning'
import { useNewQuestion } from '../../src/renderer/store/newQuestion'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const item = (over: Record<string, unknown>) => QueueItemSchema.parse({ id: 'q_1', question: 'Q', source: 'kickoff', status: 'open', created_at: '2026-12-13', parent_concept_id: null, ...over })

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ target: null, queueFilter: 'active' })
  useWorkspace.setState({
    view: sampleView({ claims: [{ id: 'cl_9', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] })
  })
})

/** Opens a card's ⋯ menu and chooses one of its entries. */
async function choose(user: ReturnType<typeof userEvent.setup>, card: HTMLElement, name: string) {
  await user.click(within(card).getByRole('button', { name: 'More actions' }))
  await user.click(within(card).getByRole('menuitem', { name }))
}

it('[R-Q-10] a question you typed can be reworded in place (Enter saves, Esc cancels) and deleted after a confirmation', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_m', question: 'How do knobs pair?', source: 'manual' }), item({ id: 'q_k', question: 'From the model', source: 'kickoff' })] })
  vi.mocked(fake().queue.reword).mockResolvedValue(item({ id: 'q_m', question: 'x', source: 'manual' }))
  render(<QueueView />)
  const cards = screen.getAllByRole('article')
  expect(within(cards[1]!).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  await choose(user, cards[0]!, 'Edit')
  const box = within(screen.getByTestId('question-edit')).getByRole('textbox')
  await user.clear(box)
  await user.type(box, '{Enter}')
  expect(fake().queue.reword).not.toHaveBeenCalled()
  await user.type(box, 'How do knobs and holes pair?{Enter}')
  await waitFor(() => expect(fake().queue.reword).toHaveBeenCalledWith('q_m', 'How do knobs and holes pair?'))
  expect(screen.queryByTestId('question-edit')).not.toBeInTheDocument()
  await choose(user, screen.getAllByRole('article')[0]!, 'Edit')
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('question-edit')).not.toBeInTheDocument()
  await choose(user, screen.getAllByRole('article')[0]!, 'Delete')
  expect(screen.getByTestId('question-delete')).toHaveTextContent('cannot be brought back')
  expect(fake().queue.delete).not.toHaveBeenCalled()
  await user.click(within(screen.getByTestId('question-delete')).getByRole('button', { name: 'Cancel' }))
  await choose(user, screen.getAllByRole('article')[0]!, 'Delete')
  await user.click(within(screen.getByTestId('question-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().queue.delete).toHaveBeenCalledWith('q_m'))
})

it('[R-Q-10] a manual question that has been explored is no longer editable', () => {
  useLearning.setState({ queue: [item({ id: 'q_m', question: 'Done', source: 'manual', status: 'exploring' })] })
  render(<QueueView />)
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
})

it('[R-Q-08] a claim challenge opens its claim under the claim’s real title, not its id', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_c', question: 'Is it?', source: 'claim_challenge', source_ref: { type: 'claim', id_or_url: 'cl_9', excerpt: '' } })] })
  render(<QueueView />)
  await user.click(within(screen.getByTestId('challenge-badge')).getByRole('button', { name: /Open/ }))
  expect(useLearning.getState().target).toMatchObject({ id: 'cl_9', title: 'Knobs drive pairing', data: 'claim' })
})

it('[R-DESK-11] secondary actions are revealed on hover or focus: they carry the reveal class, the pinned state stays visible', () => {
  useLearning.setState({ queue: [item({ id: 'q_a', question: 'A' }), item({ id: 'q_p', question: 'P', pinned: true })] })
  render(<QueueView />)
  // Pinned questions are listed first.
  const [pinned, plain] = screen.getAllByRole('article')
  expect(plain).toHaveClass('reveal-host')
  expect(within(plain!).getByRole('button', { name: 'Pin' })).toHaveClass('reveal')
  expect(within(plain!).getByRole('button', { name: 'More actions' })).toBeInTheDocument()
  expect(within(pinned!).getByRole('button', { name: 'Unpin' })).not.toHaveClass('reveal')
})

it('[R-DESK-11] a toast can be dismissed by hand, and it stays while the pointer or focus is on it', () => {
  vi.useFakeTimers()
  try {
    render(<Toasts />)
    act(() => void toast({ tone: 'success', title: 'Saved' }))
    expect(screen.getByText('Saved')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(2000))
    fireEvent.mouseEnter(screen.getByRole('status'))
    act(() => void vi.advanceTimersByTime(10_000))
    expect(screen.getByText('Saved')).toBeInTheDocument()
    fireEvent.mouseLeave(screen.getByRole('status'))
    act(() => void vi.advanceTimersByTime(3300))
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
    act(() => void toast({ tone: 'warn', title: 'Look' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Look')).not.toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

it('[R-Q-11] a new question is filed under the concept being read, which can be changed, and a card can be moved to another concept', async () => {
  const user = userEvent.setup()
  const cid = useWorkspace.getState().view!.concepts[0]!.id
  vi.mocked(fake().queue.add).mockResolvedValue(item({ id: 'q_n', question: 'Why?', source: 'manual' }))
  vi.mocked(fake().queue.setConcept).mockResolvedValue(item({ id: 'q_m', source: 'manual' }))
  useLearning.setState({ active: { id: cid, title: 'x.md', data: 'concept' }, queue: [item({ id: 'q_m', question: 'Loose', source: 'manual', parent_concept_id: null })] })
  const { useNewQuestion } = await import('../../src/renderer/store/newQuestion')
  act(() => useNewQuestion.getState().setOpen(true))
  render(<QueueView />)
  const form = screen.getByTestId('new-question')
  const pick = within(form).getByRole('combobox', { name: 'Concept' })
  expect(pick).toHaveValue(cid)
  await user.type(within(form).getByRole('textbox'), 'Why?{Enter}')
  await waitFor(() => expect(fake().queue.add).toHaveBeenCalledWith('Why?', cid))
  act(() => useNewQuestion.getState().setOpen(true))
  await user.selectOptions(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' }), '')
  expect(screen.getByTestId('new-question')).toHaveTextContent('not compiled')
  await user.click(within(screen.getAllByRole('article')[0]!).getByRole('button', { name: 'More actions' }))
  await user.selectOptions(within(screen.getAllByRole('article')[0]!).getByRole('combobox', { name: 'Move to concept' }), cid)
  await waitFor(() => expect(fake().queue.setConcept).toHaveBeenCalledWith('q_m', cid))
})

it('[R-Q-11] a concept picked for one new question is not kept for the next: the form follows what is being read again', async () => {
  const user = userEvent.setup()
  const cid = useWorkspace.getState().view!.concepts[0]!.id
  const other = useWorkspace.getState().view!.concepts[1]!.id
  vi.mocked(fake().queue.add).mockResolvedValue(item({ id: 'q_n', question: 'Why?', source: 'manual' }))
  useLearning.setState({ active: { id: cid, title: 'x.md', data: 'concept' }, queue: [] })
  const { useNewQuestion } = await import('../../src/renderer/store/newQuestion')
  act(() => useNewQuestion.getState().setOpen(true))
  render(<QueueView />)
  await user.selectOptions(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' }), other)
  await user.click(within(screen.getByTestId('new-question')).getByRole('button', { name: 'Cancel' }))
  act(() => useNewQuestion.getState().setOpen(true))
  expect(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' })).toHaveValue(cid)
  await user.selectOptions(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' }), other)
  await user.click(within(screen.getByTestId('new-question')).getByRole('textbox'))
  await user.keyboard('{Escape}')
  act(() => useNewQuestion.getState().setOpen(true))
  expect(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' })).toHaveValue(cid)
  await user.selectOptions(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' }), other)
  await user.type(within(screen.getByTestId('new-question')).getByRole('textbox'), 'Why?{Enter}')
  await waitFor(() => expect(fake().queue.add).toHaveBeenCalledWith('Why?', other))
  act(() => useNewQuestion.getState().setOpen(true))
  expect(within(screen.getByTestId('new-question')).getByRole('combobox', { name: 'Concept' })).toHaveValue(cid)
})

it('[R-Q-10] while a question is being reworded its keys stay in the box: ⌘Enter does not start an exploration, and a save in flight locks the box', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_m', question: 'How do knobs pair?', source: 'manual' })] })
  let finish!: () => void
  vi.mocked(fake().queue.reword).mockImplementationOnce(() => new Promise((r) => (finish = r as never)))
  render(<QueueView />)
  await choose(user, screen.getByRole('article'), 'Edit')
  const box = within(screen.getByTestId('question-edit')).getByRole('textbox')
  fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
  expect(fake().queue.explore).not.toHaveBeenCalled()
  expect(box).toBeDisabled()
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake().queue.reword).toHaveBeenCalledTimes(1)
  await act(async () => finish())
})

it('[R-Q-09] cancelling the new-question box clears what was typed', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [] })
  useNewQuestion.getState().setOpen(false)
  render(<QueueView />)
  await user.click(screen.getByRole('button', { name: /New question/ }))
  await user.type(within(screen.getByTestId('new-question')).getByRole('textbox'), 'half a thought')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: /New question/ }))
  expect(within(screen.getByTestId('new-question')).getByRole('textbox')).toHaveValue('')
})

it('[R-Q-10] a question of a deleted concept is grouped under a readable name, a failed pin says so, and a pinned follow-up is shown first', async () => {
  const user = userEvent.setup()
  const parent = item({ id: 'q_p', question: 'Parent', session_id: 's1', parent_concept_id: 'c_gone' })
  const child = item({ id: 'q_c', question: 'Pinned child', parent_session_id: 's1', parent_concept_id: 'c_gone', pinned: true })
  const other = item({ id: 'q_o', question: 'Plain child', parent_session_id: 's1', parent_concept_id: 'c_gone' })
  useLearning.setState({ queue: [other, parent, child] })
  vi.mocked(fake().queue.setFlags).mockRejectedValueOnce(new Error('x'))
  render(<QueueView />)
  expect(screen.getByText(/Deleted concept · 3/)).toBeInTheDocument()
  expect(screen.getAllByRole('article').map((a) => a.querySelector('p')?.textContent)).toEqual(['Pinned child', 'Parent', 'Plain child'])
  await user.click(within(screen.getAllByRole('article')[0]!).getByRole('button', { name: 'Unpin' }))
  await waitFor(() => expect(useToasts.getState().toasts.map((x) => x.title)).toContain('That did not go through. Try again.'))
})

it('[R-Q-12] the queue can be searched and filtered by status, answered questions fold away until asked for, and the inherited summary shows on hover', async () => {
  const user = userEvent.setup()
  useLearning.setState({
    queue: [
      item({ id: 'q_a', question: 'How do knobs pair?', status: 'open' }),
      item({ id: 'q_b', question: 'What breaks the cavity?', status: 'suspected_resolved' }),
      item({ id: 'q_c', question: 'Already answered', status: 'resolved' }),
      item({ id: 'q_d', question: 'Child question', status: 'open', parent_session_id: 'sess_1', parent_summary: 'The parent concluded X.', parent_summary_finalized: true })
    ]
  })
  render(<QueueView />)
  expect(screen.queryByText('Already answered')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Show 1 resolved' }))
  expect(screen.getByText('Already answered')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Hide resolved' }))
  // Status pills narrow the list.
  await user.click(screen.getByRole('button', { name: 'To confirm' }))
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText('What breaks the cavity?')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Resolved' }))
  expect(screen.getByText('Already answered')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'All' }))
  // Search looks at the question text, and an answered match is shown even while the fold is closed.
  await user.type(screen.getByRole('textbox', { name: 'Search questions' }), 'answered')
  expect(screen.getAllByRole('article')).toHaveLength(1)
  await user.clear(screen.getByRole('textbox', { name: 'Search questions' }))
  await user.type(screen.getByRole('textbox', { name: 'Search questions' }), 'nothing like this')
  expect(screen.getByText('Nothing matches.')).toBeInTheDocument()
  await user.clear(screen.getByRole('textbox', { name: 'Search questions' }))
  // The parent's summary is a hover popover on the "inherited" mark.
  const inherited = screen.getByRole('button', { name: 'Inherited from the parent conversation' })
  await user.hover(inherited)
  expect(screen.getByRole('tooltip')).toHaveTextContent('The parent concluded X.')
})

it('[R-Q-12] a double click on a card starts the exploration, but not one inside its menu or a box', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_a', question: 'How do knobs pair?', status: 'open' })] })
  const explore = vi.fn(async () => {})
  useLearning.setState({ explore } as never)
  render(<QueueView />)
  // On the text itself a double click selects a word (to copy); on the rest of the card it opens the question.
  await user.dblClick(screen.getByText('How do knobs pair?'))
  expect(explore).not.toHaveBeenCalled()
  window.getSelection()?.removeAllRanges()
  fireEvent.doubleClick(screen.getByRole('article'))
  expect(explore).toHaveBeenCalledWith('q_a')
  explore.mockClear()
  await user.dblClick(screen.getByRole('button', { name: 'More actions' }))
  expect(explore).not.toHaveBeenCalled()
})

it('[R-Q-13] the search box has a clear button and Escape clears it; when only answered questions exist the list says so; the inherited card is reachable by pointer', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_c', question: 'Already answered', status: 'resolved', parent_session_id: 'sess_1', parent_summary: 'Summary text', parent_summary_finalized: true })] })
  render(<QueueView />)
  expect(screen.getByText('No open questions — only answered ones.')).toBeInTheDocument()
  const box = screen.getByRole('textbox', { name: 'Search questions' })
  await user.type(box, 'zzz')
  await user.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(box).toHaveValue('')
  await user.type(box, 'abc{Escape}')
  expect(box).toHaveValue('')
  act(() => useLearning.setState({ queue: [item({ id: 'q_o', question: 'Still open', status: 'open', parent_session_id: 'sess_1', parent_summary: 'Summary text', parent_summary_finalized: true })] }))
  await user.hover(screen.getByRole('button', { name: 'Inherited from the parent conversation' }))
  const tip = screen.getByRole('tooltip')
  expect(tip).toHaveClass('bottom-full', 'pb-1')
  expect(screen.getByRole('button', { name: 'Inherited from the parent conversation' })).toHaveAttribute('aria-describedby', tip.id)
})

it('[R-Q-10] editing one question leaves another question editable', async () => {
  useLearning.setState({ queue: [item({ source: 'manual' }), item({ source: 'manual', id: 'q_2' })] })
  const user = userEvent.setup()
  render(<QueueView />)
  const cards = screen.getAllByRole('article')
  await choose(user, cards[0]!, 'Edit')
  await user.click(within(cards[1]!).getByRole('button', { name: 'More actions' }))
  expect(within(cards[1]!).getByRole('menuitem', { name: 'Edit' })).toBeVisible()
})

it('[R-Q-10] while a delete is on its way its buttons wait, so it is asked for once', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_m', question: 'How do knobs pair?', source: 'manual' })] })
  let finish!: () => void
  vi.mocked(fake().queue.delete).mockImplementation(() => new Promise<void>((r) => (finish = r)) as never)
  render(<QueueView />)
  await choose(user, screen.getAllByRole('article')[0]!, 'Delete')
  const ask = screen.getByTestId('question-delete')
  await user.click(within(ask).getByRole('button', { name: 'Delete' }))
  expect(within(ask).getByRole('button', { name: 'Delete' })).toBeDisabled()
  expect(within(ask).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(fake().queue.delete).toHaveBeenCalledTimes(1)
  await act(async () => finish())
})

it('[R-Q-10] Esc takes the delete question back, and a question being deleted cannot be opened or put into edit while another edit is unsaved', async () => {
  const user = userEvent.setup()
  useLearning.setState({ queue: [item({ id: 'q_a', question: 'First?', source: 'manual' }), item({ id: 'q_b', question: 'Second?', source: 'manual' })] })
  render(<QueueView />)
  await choose(user, screen.getAllByRole('article')[0]!, 'Delete')
  expect(screen.getByTestId('question-delete')).toBeInTheDocument()
  expect(within(screen.getAllByRole('article')[0]!).getByRole('button', { name: /Explore/ })).toBeDisabled()
  fireEvent.keyDown(screen.getAllByRole('article')[0]!, { key: 'Escape' })
  expect(screen.queryByTestId('question-delete')).not.toBeInTheDocument()
  await choose(user, screen.getAllByRole('article')[0]!, 'Edit')
  await user.click(within(screen.getAllByRole('article')[1]!).getByRole('button', { name: 'More actions' }))
  expect(within(screen.getAllByRole('article')[1]!).getByRole('menuitem', { name: 'Edit' })).toBeDisabled()
})

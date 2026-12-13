import type { SessionView } from '../../src/shared/workspace'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { usePaneShortcuts } from '../../src/renderer/shell/layout'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const q = QueueItemSchema.parse({ id: 'q_1', question: 'Why?', source: 'kickoff', status: 'open', created_at: '2026-12-12', parent_concept_id: 'c_02' })
const session = (busy = false): SessionView => ({
  id: 'sess_1',
  title: 'Why?',
  conceptId: 'c_02',
  questionId: q.id,
  parentSessionId: null,
  createdAt: q.created_at,
  summary: '',
  summaryFinal: false,
  busy,
  messages: [{ id: 'm_1', at: q.created_at, role: 'assistant', text: 'Sample answer' }],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
})

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ ready: false, view: null })
  fake().state.view = sampleView()
  vi.mocked(fake().queue.list).mockResolvedValue([q])
  vi.mocked(fake().queue.explore).mockResolvedValue(session())
})

async function openSession() {
  render(<App />)
  fireEvent.click(await screen.findByText(/Explore ↗/))
  await screen.findByText('Sample answer')
}

it('[R-DESK-08] closing a chat tab whose reply is finished just closes it, with no question', async () => {
  await openSession()
  fireEvent.click(screen.getByRole('button', { name: 'Close Why?' }))
  await waitFor(() => expect(screen.queryByText('Sample answer')).not.toBeInTheDocument())
  expect(screen.queryByRole('dialog', { name: /Close while it is still writing/ })).not.toBeInTheDocument()
})

it('[R-DESK-08] closing a chat tab that is still writing asks first; Escape keeps it, Enter closes it', async () => {
  const user = userEvent.setup()
  await openSession()
  act(() => fake().emit('session:changed', session(true)))
  await user.click(screen.getByRole('button', { name: 'Close Why?' }))
  const dialog = await screen.findByRole('dialog', { name: 'Close while it is still writing?' })
  expect(dialog).toHaveTextContent('keeps what has arrived')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog', { name: 'Close while it is still writing?' })).not.toBeInTheDocument()
  expect(screen.getByText('Sample answer')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Close Why?' }))
  await screen.findByRole('dialog', { name: 'Close while it is still writing?' })
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByText('Sample answer')).not.toBeInTheDocument())
})

it('[R-DESK-08] the INDEX.md tab is rendered as Markdown, not shown as source', async () => {
  fake().state.view = sampleView({ indexText: '# INDEX\n\n- **KiH** · mastered\n\n| a | b |\n| - | - |\n| 1 | 2 |\n' })
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /INDEX\.md/ }))
  const view = await screen.findByTestId('index-view')
  expect(view.querySelector('h3')).toHaveTextContent('INDEX')
  expect(view.querySelector('strong')).toHaveTextContent('KiH')
  expect(view.querySelector('table')).not.toBeNull()
})

it('[R-DESK-09] ⌘W (sent from the application menu) closes the tab being looked at', async () => {
  await openSession()
  act(() => fake().emit('desktop:closeTab', undefined))
  await waitFor(() => expect(screen.queryByText('Sample answer')).not.toBeInTheDocument())
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

function Shortcuts({ onFocus, onToggle }: { onFocus: (p: string) => void; onToggle?: () => void }) {
  usePaneShortcuts(onFocus, onToggle)
  return null
}

it('[R-DESK-09] ⌘B and ⌘\\ fold the left pane away and back, ⌘1/2/3 still move focus, and without a project the keys do nothing', () => {
  const onFocus = vi.fn()
  const onToggle = vi.fn()
  const { rerender } = render(<Shortcuts onFocus={onFocus} onToggle={onToggle} />)
  fireEvent.keyDown(window, { key: 'b', metaKey: true })
  fireEvent.keyDown(window, { key: '\\', metaKey: true })
  fireEvent.keyDown(window, { key: 'b', metaKey: true, shiftKey: true })
  fireEvent.keyDown(window, { key: 'b' })
  expect(onToggle).toHaveBeenCalledTimes(2)
  fireEvent.keyDown(window, { key: '2', metaKey: true })
  expect(onFocus).toHaveBeenCalledWith('center')
  rerender(<Shortcuts onFocus={onFocus} />)
  fireEvent.keyDown(window, { key: 'b', metaKey: true })
  expect(onToggle).toHaveBeenCalledTimes(2)
})

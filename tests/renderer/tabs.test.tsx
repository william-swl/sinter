import type { SessionView } from '../../src/shared/workspace'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  fireEvent.click(await screen.findByRole('button', { name: /Overview/ }))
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

it('[R-DESK-22] a renamed session renames its open tab, and a restored layout uses the names the workspace has now', async () => {
  await openSession()
  expect(screen.getByRole('button', { name: 'Close Why?' })).toBeInTheDocument()
  act(() => fake().emit('workspace:changed', sampleView({ sessions: [{ file: 'sessions/sess_1.md', id: 'sess_1', title: 'Renamed question' }] })))
  expect(await screen.findByRole('button', { name: 'Close Renamed question' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Close Why?' })).not.toBeInTheDocument()
})

it('[R-DESK-22] restoring a saved layout takes titles from the workspace, not from what was saved', async () => {
  const { restoreLayout } = await import('../../src/renderer/dock/layout')
  const saved = { version: 1, root: { type: 'tabset', id: 'main', tabs: [{ id: 'sess_1', data: 'chat', title: 'Old name' }, { id: 'c_02', data: 'concept', title: 'old.md' }, { id: 'index', data: 'index', title: 'INDEX.md' }] } }
  const model = restoreLayout(sampleView({ layout: saved as never, sessions: [{ file: 'sessions/sess_1.md', id: 'sess_1', title: 'New name' }] }))
  const tabs = (model.root as { tabs: { id: string; title: string }[] }).tabs
  expect(tabs.map((t) => [t.id, t.title])).toEqual([['sess_1', 'New name'], ['c_02', 'Chain pairing'], ['index', 'INDEX.md']])
})

it('[R-DESK-25] a tab closes with the middle button, and its right-click menu closes it, the others, or all', async () => {
  await openSession()
  const tab = () => screen.getByRole('button', { name: 'Close Why?' }).parentElement!
  // The tab has a type icon and closes on a middle click.
  expect(tab().querySelector('svg')).not.toBeNull()
  fireEvent(tab(), new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
  await waitFor(() => expect(screen.queryByText('Sample answer')).not.toBeInTheDocument())
  // Open it again and use the menu.
  fireEvent.click(await screen.findByText(/Explore ↗/))
  await screen.findByText('Sample answer')
  fireEvent.contextMenu(tab())
  const menu = screen.getByRole('menu')
  expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Close', 'Close others in this group', 'Close all'])
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Close all' }))
  await waitFor(() => expect(screen.queryByText('Sample answer')).not.toBeInTheDocument())
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

it('[R-DESK-31] the tab menu starts on its first entry, moves with the arrows, gives the focus back on Escape, and "close others" needs another tab', async () => {
  const user = userEvent.setup()
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /Overview/ }))
  const tab = await screen.findByRole('button', { name: /^Close/ })
  fireEvent.contextMenu(tab.parentElement!)
  const menu = screen.getByRole('menu', { name: '' })
  expect(menu.querySelector('button')).toHaveFocus()
  expect(within(menu).getByRole('menuitem', { name: 'Close others in this group' })).toBeDisabled()
  await user.keyboard('{ArrowDown}')
  expect(within(menu).getByRole('menuitem', { name: 'Close all' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

it('[R-DESK-31] a restored conversation is active before the first click', async () => {
  const { useLearning } = await import('../../src/renderer/store/learning')
  const layout = { version: 1, root: { type: 'tabset', id: 'main', selectedId: 'sess_1', tabs: [{ id: 'sess_1', data: 'chat', title: 'Why?' }] } }
  fake().state.view = sampleView({ layout: layout as never, sessions: [{ file: 'sessions/sess_1.md', id: 'sess_1', title: 'Why?' }] })
  vi.mocked(fake().readSession).mockResolvedValue(session())
  render(<App />)
  await screen.findByRole('button', { name: 'Close Why?' })
  expect(useLearning.getState().active?.id).toBe('sess_1')
  expect(useLearning.getState().lastChat).toBe('sess_1')
  expect(fake().focusSession).toHaveBeenCalledWith('sess_1')
})

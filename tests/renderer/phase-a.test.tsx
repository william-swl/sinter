import type { SessionView } from '../../src/shared/workspace'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { setLanguage } from '../../src/renderer/i18n'
import { Combobox } from '../../src/renderer/ui/Combobox'
import { Modal } from '../../src/renderer/ui/Modal'
import { Toasts } from '../../src/renderer/shell/Toasts'
import { CompilerPill } from '../../src/renderer/shell/CompilerPill'
import { ActivityView } from '../../src/renderer/logs/ActivityView'
import { useLearning } from '../../src/renderer/store/learning'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const q = QueueItemSchema.parse({ id: 'q_1', question: 'Why?', source: 'kickoff', status: 'open', created_at: '2026-12-12', parent_concept_id: 'c_02' })
const session: SessionView = {
  id: 'sess_1', title: 'Why?', conceptId: 'c_02', questionId: q.id, parentSessionId: null, createdAt: q.created_at, summary: '', summaryFinal: false, busy: false,
  messages: [{ id: 'm_1', at: q.created_at, role: 'assistant', text: 'Sample answer' }],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
}

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
})

it('[R-DESK-11] the same toast again keeps its card, counts up, and restarts its timer', () => {
  const first = toast({ tone: 'warn', title: 'Saved late' })
  const again = toast({ tone: 'warn', title: 'Saved late' })
  expect(again).toBe(first)
  expect(useToasts.getState().toasts).toHaveLength(1)
  expect(useToasts.getState().toasts[0]!.count).toBe(2)
  render(<Toasts />)
  expect(screen.getByTestId('toast-count')).toHaveTextContent('×2')
})

it('[R-DESK-11] a full stack makes room from calm notices first, never drops an error for a calm one, and lets errors stack to six', () => {
  for (const n of [1, 2, 3, 4]) toast({ tone: 'error', title: `E${n}` })
  toast({ tone: 'success', title: 'calm' })
  expect(useToasts.getState().toasts.map((t) => t.title)).toEqual(['E1', 'E2', 'E3', 'E4'])
  toast({ tone: 'error', title: 'E5' })
  toast({ tone: 'error', title: 'E6' })
  expect(useToasts.getState().toasts).toHaveLength(6)
  toast({ tone: 'error', title: 'E7' })
  expect(useToasts.getState().toasts.map((t) => t.title)).toEqual(['E2', 'E3', 'E4', 'E5', 'E6', 'E7'])
})

it('[R-DESK-29] a combobox list closes when its box scrolls out of view, and stays inside the right edge', async () => {
  const user = userEvent.setup()
  render(<Combobox label="Pick" options={[{ value: 'a', label: 'A' }]} value={[]} onChange={vi.fn()} />)
  const box = screen.getByLabelText('Pick').closest('.l-input')!.parentElement!
  box.getBoundingClientRect = () => ({ left: window.innerWidth - 20, right: window.innerWidth + 180, top: 10, bottom: 40, width: 200, height: 30, x: 0, y: 0, toJSON: () => '' })
  await user.click(screen.getByLabelText('Pick'))
  const list = screen.getByRole('listbox')
  expect(parseFloat(list.style.left) + parseFloat(list.style.width)).toBeLessThanOrEqual(window.innerWidth)
  expect(list.querySelector('input')).toBeNull()
  box.getBoundingClientRect = () => ({ left: 0, right: 200, top: -100, bottom: -70, width: 200, height: 30, x: 0, y: 0, toJSON: () => '' })
  act(() => void window.dispatchEvent(new Event('scroll')))
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('[R-DESK-08] Enter on a custom ARIA control inside a dialog does not confirm it', () => {
  const confirm = vi.fn()
  render(<Modal title="T" onClose={vi.fn()} onConfirm={confirm}><div role="tab" tabIndex={0} data-testid="tab">x</div><div data-testid="plain" tabIndex={0}>y</div></Modal>)
  fireEvent.keyDown(screen.getByTestId('tab'), { key: 'Enter' })
  expect(confirm).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByTestId('plain'), { key: 'Enter' })
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('[R-DESK-08] Tab in a dialog skips controls that are hidden', () => {
  render(<Modal title="T" onClose={vi.fn()}><button>one</button><button style={{ visibility: 'hidden' }}>ghost</button></Modal>)
  const one = screen.getByRole('button', { name: 'one' })
  const close = screen.getAllByRole('button').at(-1)!
  // Every visible control is first/last: Tab from the last visible one wraps instead of landing on the hidden button.
  const visible = screen.getAllByRole('button').filter((b) => b.textContent !== 'ghost')
  visible.at(-1)!.focus()
  fireEvent.keyDown(visible.at(-1)!, { key: 'Tab' })
  expect(document.activeElement).toBe(visible[0])
  expect(one).toBeInTheDocument()
  expect(close).toBeInTheDocument()
})

it('[R-COMP-08] Esc backs out of "skip all?" first and only the next Esc closes the list', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView() })
  const concept = useWorkspace.getState().view!.concepts[0]!
  useLearning.setState({ compiler: { state: 'error', pending: 2, concepts: [concept.id], problem: { kind: 'invalid_output', task: 'wiki_compiler' } as never } })
  render(<CompilerPill />)
  await user.click(screen.getByRole('button', { name: 'Compilation failed' }))
  await user.click(screen.getByRole('button', { name: 'Skip this batch' }))
  expect(screen.getByTestId('skip-confirm')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('skip-confirm')).toBeNull()
  expect(screen.getByTestId('compiler-detail')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('compiler-detail')).toBeNull()
})

it('[R-DESK-12] activity: a failed copy says so, and a filter with no hits offers to show everything', async () => {
  vi.mocked(fake().logs).mockResolvedValue([{ ts: '2026-12-12T10:00:00Z', trace_id: 'tr_1', event: 'ingest.done', payload: { file: 'raw/a.pdf', sections: 2 } }] as never)
  useWorkspace.setState({ view: sampleView(), traceId: 'tr_abc' })
  render(<ActivityView />)
  await screen.findByTestId('activity-list')
  fireEvent.click(screen.getByRole('button', { name: 'Problems' }))
  expect(screen.getByTestId('activity-nomatch')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
  expect(screen.getByTestId('activity-list')).toBeInTheDocument()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
  fireEvent.click(screen.getByRole('button', { name: 'Technical details' }))
  fireEvent.click(await screen.findByTestId('trace-id'))
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Could not copy'))
})

it('[R-DESK-25] a tab menu closed by clicking elsewhere does not pull the focus back; Escape does', async () => {
  useWorkspace.setState({ ready: false, view: null })
  fake().state.view = sampleView()
  vi.mocked(fake().queue.list).mockResolvedValue([q])
  vi.mocked(fake().queue.explore).mockResolvedValue(session)
  render(<App />)
  fireEvent.click(await screen.findByText(/Explore ↗/))
  await screen.findByText('Sample answer')
  const opener = screen.getByRole('button', { name: 'Close Why?' })
  const tab = opener.parentElement!
  opener.focus()
  const refocus = vi.spyOn(opener, 'focus')
  fireEvent.contextMenu(tab)
  fireEvent.pointerDown(screen.getByLabelText('Filter…'))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(refocus).not.toHaveBeenCalled()
  opener.focus()
  refocus.mockClear()
  fireEvent.contextMenu(tab)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(refocus).toHaveBeenCalledTimes(1)
  fireEvent.contextMenu(tab)
  fireEvent.blur(window)
  expect(screen.queryByRole('menu')).toBeNull()
  // The main process hears whether there is a tab for ⌘W to close.
  expect(fake().canCloseTab).toHaveBeenLastCalledWith(true)
  expect(within(document.body).getByTestId('compiler-pill')).toBeInTheDocument()
})

it('[R-DESK-25] the tab bar overflow marks are not recomputed when only the page body changes (streaming text)', async () => {
  useWorkspace.setState({ ready: false, view: null })
  fake().state.view = sampleView()
  vi.mocked(fake().queue.list).mockResolvedValue([q])
  vi.mocked(fake().queue.explore).mockResolvedValue(session)
  render(<App />)
  fireEvent.click(await screen.findByText(/Explore ↗/))
  const answer = await screen.findByText('Sample answer')
  await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
  const spy = vi.spyOn(Element.prototype, 'toggleAttribute')
  await act(async () => {
    answer.appendChild(document.createTextNode(' more'))
    answer.firstChild!.textContent = 'Sample answer, longer'
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  })
  expect(spy.mock.calls.filter(([name]) => String(name).startsWith('data-overflow'))).toHaveLength(0)
  spy.mockRestore()
})

it('[R-DESK-10] forgetting a recent workspace forgets which sections of its list were folded', async () => {
  localStorage.setItem('sinter.left.folded:/tmp/gone', '{"raw":true}')
  await useWorkspace.getState().removeRecent('/tmp/gone')
  expect(localStorage.getItem('sinter.left.folded:/tmp/gone')).toBeNull()
})

it('[R-DESK-08] tag text typed while a slow save runs stays and is not sent again', async () => {
  const { TagInput } = await import('../../src/renderer/ui/TagInput')
  let finish!: (ok: boolean) => void
  const save = vi.fn(() => new Promise<boolean>((r) => { finish = r }))
  render(<TagInput label="Tags" value={[]} onChange={save} />)
  const box = screen.getByLabelText('Tags')
  fireEvent.change(box, { target: { value: 'abc' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  fireEvent.change(box, { target: { value: 'abcde' } })
  await act(async () => finish(true))
  expect(box).toHaveValue('de')
})

it('[R-ING-24] a row with its own action (import, cancel, retry) lays the hover actions beside it instead of over it', async () => {
  const { RawRow } = await import('../../src/renderer/shell/RawRow')
  const { FileText } = await import('lucide-react')
  const file = { file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf' as const, indexed: false }
  const { container, rerender } = render(<RawRow file={file} status={undefined} Icon={FileText} />)
  expect(container.querySelector('.reveal-float')).toHaveClass('reveal-inline')
  rerender(<RawRow file={{ ...file, indexed: true }} status={undefined} Icon={FileText} />)
  expect(container.querySelector('.reveal-float')).not.toHaveClass('reveal-inline')
  rerender(<RawRow file={{ ...file, indexed: true }} status={{ file: 'raw/a.pdf', state: 'parsing' }} Icon={FileText} />)
  expect(container.querySelector('.reveal-float')).toHaveClass('reveal-inline')
})

it('[R-OBS-08] the cache panel opens downward when asked to (the activity tab has no room above it)', async () => {
  const { CacheStatus } = await import('../../src/renderer/shell/CacheStatus')
  render(<CacheStatus placement="bottom" />)
  fireEvent.click(screen.getByRole('button', { name: /Prompt cache|Cache/ }))
  const panel = await screen.findByRole('dialog')
  // Placed against the viewport: below the button when asked to, above it otherwise.
  expect(panel.style.top).not.toBe('')
  expect(panel.style.bottom).toBe('')
})

it('[R-DESK-12] activity: a slow earlier answer does not cover the newer list', async () => {
  const answers: ((rows: never) => void)[] = []
  vi.mocked(fake().logs).mockImplementation(() => new Promise((resolve) => answers.push(resolve as never)))
  useWorkspace.setState({ view: sampleView() })
  render(<ActivityView />)
  await waitFor(() => expect(answers).toHaveLength(1))
  act(() => fake().emit('trace:changed', undefined as never))
  await waitFor(() => expect(answers).toHaveLength(2), { timeout: 2000 })
  const row = (event: string) => [{ ts: '2026-12-12T10:00:00Z', trace_id: 'tr_1', event, payload: {} }] as never
  await act(async () => answers[1]!(row('ingest.done')))
  await act(async () => answers[0]!(row('compile.done')))
  expect(screen.queryByText(/compile/i)).not.toBeInTheDocument()
})

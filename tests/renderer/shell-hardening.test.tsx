import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileText } from 'lucide-react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { HistoryModal } from '../../src/renderer/overlays/HistoryModal'
import { BriefDialog } from '../../src/renderer/overlays/BriefDialog'
import { ProviderPanel } from '../../src/renderer/workspace/ProviderPanel'
import { LogsView } from '../../src/renderer/logs/LogsView'
import { CompilerPill } from '../../src/renderer/shell/CompilerPill'
import { usePaneShortcuts, useShellLayout } from '../../src/renderer/shell/layout'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { GlobalDrop } from '../../src/renderer/shell/GlobalDrop'
import { RawRow } from '../../src/renderer/shell/RawRow'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  localStorage.clear()
  useToasts.setState({ toasts: [] })
  useLearning.setState({ active: null, target: null, ingest: [] })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-DESK-10] the filter shows how many match in each section, says so when nothing does, and has a clear button', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  await user.type(screen.getByLabelText('Filter…'), 'pairing')
  expect(screen.getByText('1/2')).toBeInTheDocument() // concepts
  expect(screen.getAllByText('1/1').length).toBeGreaterThan(0) // sessions
  expect(screen.queryByTestId('left-no-match')).not.toBeInTheDocument()
  await user.clear(screen.getByLabelText('Filter…'))
  await user.type(screen.getByLabelText('Filter…'), 'zzzz')
  expect(screen.getByTestId('left-no-match')).toHaveTextContent('Nothing matches “zzzz”')
  await user.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(screen.getByLabelText('Filter…')).toHaveValue('')
  expect(screen.queryByTestId('left-no-match')).not.toBeInTheDocument()
})

it('[R-DESK-10] only files dragged over the window light it up, a drop is reported, and a failed import says so', async () => {
  render(<><GlobalDrop /><LeftPane /></>)
  fireEvent.dragEnter(document.body, { dataTransfer: { types: ['text/plain'] } })
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  fireEvent.dragEnter(document.body, { dataTransfer: { types: ['Files'] } })
  expect(screen.getByTestId('drop-overlay')).toBeInTheDocument()
  vi.mocked(fake().ingest.importFiles).mockResolvedValueOnce({ added: ['raw/a.pdf'], failed: [] })
  fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.pdf'), new File(['b'], 'b.pdf')] } })
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Imported 1 of 2 files'))
  vi.mocked(fake().ingest.importFiles).mockRejectedValueOnce(new Error('nope'))
  fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.pdf')] } })
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Could not import the files.'))
  vi.mocked(fake().ingest.pick).mockRejectedValueOnce(new Error('nope'))
  fireEvent.click(screen.getByRole('button', { name: /Import|Ingest/ }))
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.title).toBe('Could not import the files.'))
})

it('[R-DESK-10] each concept row tells its mastery in words, not only in colour', () => {
  render(<LeftPane />)
  expect(screen.getAllByRole('img', { name: 'Mastered' }).length).toBeGreaterThan(0)
  expect(screen.getAllByRole('img', { name: 'Exploring' }).length).toBeGreaterThan(0)
})

it('[R-ING-24] a file that is being ingested cannot be deleted from its row', () => {
  const file = { file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf' as const, indexed: false }
  const { rerender } = render(<RawRow file={file} status={{ file: 'raw/a.pdf', state: 'parsing' }} Icon={FileText} />)
  expect(screen.getByRole('button', { name: /Delete · a\.pdf/ })).toBeDisabled()
  rerender(<RawRow file={file} status={{ file: 'raw/a.pdf', state: 'failed' }} Icon={FileText} />)
  expect(screen.getByRole('button', { name: /Delete · a\.pdf/ })).toBeEnabled()
})

it('[R-DESK-12] the log says it is loading, says when it cannot be read, and an open row stays open when newer events arrive', async () => {
  const older = { ts: '2026-12-12T10:00:00Z', trace_id: 'tr_1', event: 'ingest.done', payload: { file: 'a.pdf' } }
  const newer = { ts: '2026-12-12T10:05:00Z', trace_id: 'tr_2', event: 'chat.sent', payload: { q: 'hi' } }
  vi.mocked(fake().logs).mockRejectedValueOnce(new Error('x'))
  const failing = render(<LogsView />)
  expect(await screen.findByText('Could not read the logs.')).toBeInTheDocument()
  expect(screen.queryByText(/No log events/i)).not.toBeInTheDocument()
  failing.unmount()
  let calls = 0
  vi.mocked(fake().logs).mockImplementation(async () => (calls++ === 0 ? [older] : [older, newer]) as never)
  render(<LogsView />)
  fireEvent.click(await screen.findByText(/file=a\.pdf/))
  expect(screen.getByTestId('log-json')).toBeInTheDocument()
  act(() => fake().emit?.('trace:changed', undefined as never))
  await waitFor(() => expect(screen.getAllByTestId('log-row')).toHaveLength(2))
  expect(screen.getByTestId('log-json')).toHaveTextContent('a.pdf')
})

it('[R-COMP-08] Retry now and Skip are locked while they run, and a failure is reported', async () => {
  const user = userEvent.setup()
  const concept = useWorkspace.getState().view!.concepts[0]!
  useLearning.setState({ compiler: { state: 'error', pending: 1, concepts: [concept.id], problem: { kind: 'invalid_output', message: 'x' } as never } })
  let release: () => void = () => {}
  vi.mocked(fake().compiler.flush).mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
  render(<CompilerPill />)
  const retry = screen.getByRole('button', { name: 'Retry now' })
  await user.click(retry)
  expect(retry).toBeDisabled()
  release()
  await waitFor(() => expect(retry).toBeEnabled())
  vi.mocked(fake().compiler.flush).mockRejectedValueOnce(new Error('boom'))
  await user.click(retry)
  await waitFor(() => expect(useToasts.getState().toasts[0]?.title).toBe('The compiler could not do that.'))
})

it('[R-DESK-01] narrowing the window folds both side panes, and widening it brings back only the ones that were open', () => {
  let narrow = false
  const listeners = new Set<(e: { matches: boolean }) => void>()
  window.matchMedia = ((q: string) => ({
    get matches() {
      return narrow
    },
    media: q,
    addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: (e: { matches: boolean }) => void) => listeners.delete(cb)
  })) as never
  const { result } = renderHook(() => useShellLayout(true))
  const pane = (folded: boolean) => {
    const state = { folded, collapse: vi.fn(() => void (state.folded = true)), expand: vi.fn(() => void (state.folded = false)), isCollapsed: () => state.folded }
    return state
  }
  const left = pane(false)
  const right = pane(true) // the person had folded this one away by hand
  ;(result.current.leftRef as { current: unknown }).current = left
  ;(result.current.rightRef as { current: unknown }).current = right
  act(() => {
    narrow = true
    listeners.forEach((l) => l({ matches: true }))
  })
  expect(left.collapse).toHaveBeenCalled()
  act(() => {
    narrow = false
    listeners.forEach((l) => l({ matches: false }))
  })
  expect(left.expand).toHaveBeenCalled()
  expect(right.expand).not.toHaveBeenCalled()
})

it('[R-SNAP-06] a history list that fails to load says so and can be retried; a snapshot with no file differences says that', async () => {
  const user = userEvent.setup()
  const entries = [{ snapshot_id: 'snap_1', ts: new Date().toISOString(), actor: 'user' as const, reason: 'edit', affected_files: [], absent: [] }]
  vi.mocked(fake().history.list).mockRejectedValueOnce(new Error('x')).mockResolvedValue(entries as never)
  vi.mocked(fake().preview).mockResolvedValue([])
  render(<HistoryModal close={() => {}} />)
  expect(await screen.findByText('Could not load the history.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await user.click(await screen.findByRole('button', { name: /Edited/ }))
  expect(await screen.findByTestId('history-no-diff')).toBeInTheDocument()
})

it('[R-BRIEF-02] while a new choice is being previewed the old text cannot be copied or exported', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({
    view: sampleView({ claims: [{ id: 'cl_1', title: 'Knobs', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }, { id: 'cl_2', title: 'Cavity', status: 'hypothesis', slug: 'c', file: 'claims/c.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] })
  })
  let release: (p: { title: string; markdown: string; hash: string; flagged: number }) => void = () => {}
  vi.mocked(fake().brief.preview)
    .mockResolvedValueOnce({ title: 't', markdown: '# first', hash: 'h0', flagged: 0 })
    .mockImplementationOnce(() => new Promise((r) => (release = r)))
  render(<BriefDialog />)
  await user.click(screen.getByLabelText('Cavity'))
  await waitFor(() => expect(screen.getByTestId('brief-preview')).toHaveTextContent('first'))
  await user.click(screen.getByLabelText('Knobs'))
  expect(screen.getByTestId('brief-preview')).toHaveTextContent('Updating the preview…')
  expect(screen.getByRole('button', { name: 'Export Markdown' })).toBeDisabled()
  // The preview is asked for once the hand has settled (a short pause after the last click).
  await waitFor(() => expect(fake().brief.preview).toHaveBeenCalledTimes(2))
  await act(async () => release({ title: 't', markdown: '# second', hash: 'h1', flagged: 0 }))
  expect(screen.getByTestId('brief-preview')).toHaveTextContent('second')
  expect(screen.getByRole('button', { name: 'Export Markdown' })).toBeEnabled()
})

it('[R-PROV-06] only a paused provider is amber, and Re-check is locked while it runs', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({
    providers: {
      providers: [
        { id: 'a', type: 'cli', ok: true, detail: 'v1' },
        { id: 'b', type: 'cli', ok: true, detail: 'v1' }
      ],
      circuit: { open: true, providers: [{ id: 'a', reason: 'x', cause: { kind: 'failures', count: 3 } }] },
      configErrors: [],
      models: {}
    } as never
  })
  let release: () => void = () => {}
  vi.mocked(fake().providers.recheck).mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
  const { container } = render(<ProviderPanel full />)
  const dots = container.querySelectorAll('[data-testid="provider-panel"] .rounded-full.shrink-0')
  expect(dots[0]).toHaveClass('bg-exploring')
  expect(dots[1]).toHaveClass('bg-mastered')
  await user.click(screen.getByRole('button', { name: 'Re-check' }))
  expect(screen.getByRole('button', { name: 'Re-check' })).toBeDisabled()
  await act(async () => release())
  expect(screen.getByRole('button', { name: 'Re-check' })).toBeEnabled()
})

it('[R-DESK-28] ⌘⇧B folds the right pane the way ⌘B folds the left one, and the row actions float over the row instead of taking its title’s width', () => {
  const left = vi.fn()
  const right = vi.fn()
  const { unmount } = renderHook(() => usePaneShortcuts(() => {}, left, right))
  fireEvent.keyDown(window, { key: 'b', metaKey: true })
  expect(left).toHaveBeenCalledTimes(1)
  expect(right).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'B', metaKey: true, shiftKey: true })
  expect(right).toHaveBeenCalledTimes(1)
  expect(left).toHaveBeenCalledTimes(1)
  unmount()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf', indexed: true }] }) })
  render(<LeftPane />)
  const row = screen.getByTestId('raw-row')
  expect(within(row).getByTestId('raw-head')).toHaveClass('reveal-host')
  const delete_ = within(row).getByRole('button', { name: /Delete/ })
  expect(delete_.closest('.reveal-float')).not.toBeNull()
  // The key caps ⌘1 / ⌘3 are no longer drawn in the headers; they are in the tooltips.
  expect(screen.queryByText('⌘1')).not.toBeInTheDocument()
})

it('[R-DESK-28] pane shortcuts respect editing and modal focus', () => {
  const action = vi.fn()
  renderHook(() => usePaneShortcuts(action, action))
  render(<input aria-label="editor" />)
  fireEvent.keyDown(screen.getByLabelText('editor'), { key: 'b', metaKey: true })
  render(<div role="dialog" aria-modal="true" />)
  fireEvent.keyDown(window, { key: '1', metaKey: true })
  expect(action).not.toHaveBeenCalled()
})

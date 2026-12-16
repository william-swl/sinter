import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { Actions } from '../../src/renderer/overlays/Actions'
import { fuzzyScore, search } from '../../src/renderer/overlays/search'
import { sourceTabId } from '../../src/renderer/source/tab'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ target: null, ingest: [] })
  useWorkspace.setState({
    view: sampleView({
      claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'knobs', file: 'claims/knobs.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }],
      raw: [
        { file: 'raw/paper_2025.pdf', name: 'paper_2025.pdf', kind: 'pdf', indexed: true },
        { file: 'raw/scan.pdf', name: 'scan.pdf', kind: 'pdf', indexed: false }
      ]
    })
  })
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper_2025.pdf', title: 'P', sections: [{ id: 's1', title: 'Intro' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
})

it('[R-DESK-09] fuzzy matching: a contained query beats scattered letters, earlier beats later, and no match is null', () => {
  expect(fuzzyScore('kih', 'Chain pairing (KiH)')!).toBeGreaterThan(fuzzyScore('kih', 'k_i_h notes')!)
  expect(fuzzyScore('pair', 'pairing')!).toBeGreaterThan(fuzzyScore('pair', 'chain pairing')!)
  expect(fuzzyScore('cp', 'Chain pairing')).not.toBeNull()
  expect(fuzzyScore('xyz', 'Chain pairing')).toBeNull()
  expect(fuzzyScore('  ', 'anything')).toBe(0)
  const hits = search('pair', [
    { group: 'a', label: 'Pairing rules', value: 1 },
    { group: 'b', label: 'Chain pairing', value: 2 },
    { group: 'a', label: 'Unrelated', value: 3 },
    { group: 'a', label: 'Mispairing', value: 4 }
  ], ['b', 'a'])
  expect(hits.map((h) => h.value)).toEqual([2, 1, 4])
})

it('[R-DESK-09] ⌘K searches commands and the whole project; arrow keys and Enter open the match', async () => {
  const user = userEvent.setup()
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const box = await screen.findByPlaceholderText(/Search concepts, claims, files, sessions/)
  expect(within(screen.getByTestId('palette')).getAllByRole('option').length).toBeGreaterThan(5)
  await user.type(box, 'chain')
  const options = within(screen.getByTestId('palette')).getAllByRole('option')
  expect(options[0]).toHaveTextContent('Chain pairing')
  expect(options.length).toBeLessThanOrEqual(5)
  await user.keyboard('{Enter}')
  expect(useLearning.getState().target).toMatchObject({ id: 'c_02', data: 'concept' })
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'knobs')
  expect(screen.getByText('Claims')).toBeInTheDocument()
  await user.keyboard('{Enter}')
  expect(useLearning.getState().target).toMatchObject({ id: 'cl_1', data: 'claim' })
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'paper')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/paper_2025.pdf', 'p1_chunk1'), data: 'source' }))
})

it('[R-DESK-09] a session is found by its title, a file that is not ingested offers to ingest, and no match says so', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().session.open).mockResolvedValue({ id: 'sess_1', title: 'Explore: chain pairing', conceptId: 'c_02', questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false, messages: [], context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 } })
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'explore')
  expect(screen.getByText('Sessions')).toBeInTheDocument()
  await user.keyboard('{Enter}')
  await waitFor(() => expect(fake().session.open).toHaveBeenCalledWith('sess_1'))
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'scan')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Ingest it first to read it' }))
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'zzzzzz')
  expect(await screen.findByText('Nothing matches.')).toBeInTheDocument()
})

it('[R-DESK-09] the arrow keys move through the results across groups and wrap', async () => {
  const user = userEvent.setup()
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const box = await screen.findByPlaceholderText(/Search concepts/)
  await user.type(box, 'pair')
  const selected = () => within(screen.getByTestId('palette')).getAllByRole('option').findIndex((o) => o.getAttribute('aria-selected') === 'true')
  expect(selected()).toBe(0)
  await user.keyboard('{ArrowDown}')
  expect(selected()).toBe(1)
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(selected()).toBe(within(screen.getByTestId('palette')).getAllByRole('option').length - 1)
})

it('[R-DESK-09] the diagnostic report’s Copy button confirms with “Copied”; the top bar has no bare ⌘⇧F button', async () => {
  const user = userEvent.setup()
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  vi.mocked(fake().report).mockResolvedValue('REPORT TEXT')
  render(<Actions />)
  expect(screen.queryByRole('button', { name: '⌘⇧F' })).not.toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  await user.type(await screen.findByPlaceholderText(/Search concepts/), 'report')
  await user.keyboard('{Enter}')
  await screen.findByText('REPORT TEXT')
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy' })))
  expect(writeText).toHaveBeenCalledWith('REPORT TEXT')
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
})

it('[R-DESK-14] with nothing typed the palette lists what was opened last, then the commands, including the three create commands', async () => {
  const user = userEvent.setup()
  localStorage.setItem(`sinter.recent.${useWorkspace.getState().view!.root}`, JSON.stringify([{ kind: 'claim', id: 'cl_1' }, { kind: 'concept', id: 'gone' }]))
  render(<Actions />)
  await user.click(screen.getByRole('button', { name: /Commands|Command/i }))
  const list = await screen.findByTestId('palette')
  const options = within(list).getAllByRole('option')
  expect(options[0]).toHaveTextContent('Knobs drive pairing')
  expect(within(list).getByText('Recent')).toBeInTheDocument()
  expect(within(list).queryByText('gone')).not.toBeInTheDocument()
  for (const name of ['New concept', 'New question', 'Import a source']) expect(within(list).getByRole('option', { name })).toBeInTheDocument()
  await user.click(within(list).getByRole('option', { name: 'New question' }))
  const { useNewQuestion } = await import('../../src/renderer/store/newQuestion')
  expect(useNewQuestion.getState().open).toBe(true)
})

it('[R-DESK-14] the highlighted row is scrolled into view as the arrows move it', async () => {
  const user = userEvent.setup()
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  render(<Actions />)
  await user.click(screen.getByRole('button', { name: /Command/i }))
  await screen.findByTestId('palette')
  scroll.mockClear()
  await user.keyboard('{ArrowDown}')
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
})

it('[R-DESK-17] typing also searches the text itself: matches show below the title matches with a snippet, and open the concept, session or the source at that passage', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().workspace.search).mockResolvedValue([
    { kind: 'concept', id: 'c_02', title: 'Chain pairing', slug: 'chain-pairing', before: 'reduces ', match: 'mispairing', after: ' of heavy chains', at: 3 },
    { kind: 'raw', id: 'raw/paper_2025.pdf', title: 'Paper', source: 'raw/paper_2025.pdf', chunkId: 'p2_chunk1', page: 2, before: 'the ', match: 'mispairing', after: ' rate rises', at: 9 }
  ])
  render(<Actions />)
  await user.click(screen.getByRole('button', { name: /Command/i }))
  await user.type(await screen.findByPlaceholderText(/./), 'mispairing')
  const list = await screen.findByTestId('palette')
  await waitFor(() => expect(within(list).getAllByTestId('body-hit')).toHaveLength(2))
  expect(fake().workspace.search).toHaveBeenCalledWith('mispairing')
  expect(within(list).getByText('Body matches')).toBeInTheDocument()
  expect(within(list).getAllByTestId('body-hit')[1]).toHaveTextContent('the mispairing rate rises')
  await user.click(within(list).getAllByRole('option', { name: /Paper/ })[0]!)
  expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/paper_2025.pdf', 'p2_chunk1'), data: 'source' })
})

it('[R-DESK-17] a single typed letter does not search the text', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().workspace.search).mockClear()
  render(<Actions />)
  await user.click(screen.getByRole('button', { name: /Command/i }))
  await user.type(await screen.findByPlaceholderText(/./), 'm')
  await new Promise((r) => setTimeout(r, 250))
  expect(fake().workspace.search).not.toHaveBeenCalled()
})

it('[R-DESK-17] while the next answer is on its way the old matches stay (faded) and “Searching…” replaces “no results”; one Chinese character is enough to search', async () => {
  const user = userEvent.setup()
  let answer!: (hits: never[]) => void
  vi.mocked(fake().workspace.search).mockReset()
  vi.mocked(fake().workspace.search).mockImplementation(() => new Promise((r) => (answer = r as never)))
  render(<Actions />)
  await user.click(screen.getByRole('button', { name: /Command/i }))
  await user.type(await screen.findByPlaceholderText(/./), '异')
  await waitFor(() => expect(fake().workspace.search).toHaveBeenCalledWith('异'))
  expect(screen.getByTestId('palette')).toHaveAttribute('aria-busy', 'true')
  expect(screen.getByRole('status')).toHaveTextContent('Searching…')
  answer([])
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Nothing matches.'))
  expect(screen.getByTestId('palette')).toHaveAttribute('aria-busy', 'false')
})

it('[R-DESK-09] ⌘⇧Z in a text field is the field’s own redo; elsewhere it still opens the history', async () => {
  render(
    <>
      <textarea aria-label="notes" />
      <Actions />
    </>
  )
  const notes = screen.getByLabelText('notes')
  notes.focus()
  const redo = new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })
  notes.dispatchEvent(redo)
  expect(redo.defaultPrevented).toBe(false)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.keyDown(document.body, { key: 'Z', metaKey: true, shiftKey: true })
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})

it('[R-DESK-09] when the results shrink under the highlighted row, Enter opens the last one instead of failing', async () => {
  const user = userEvent.setup()
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const box = await screen.findByPlaceholderText(/Search concepts, claims, files, sessions/)
  await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}')
  fireEvent.change(box, { target: { value: 'zzzzqq' } })
  await user.type(box, '{Enter}')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

it('[R-DESK-27] every row of ⌘K has an icon, commands show their shortcut at the right, and the developer commands sit in a group of their own at the end', async () => {
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const list = await screen.findByTestId('palette')
  const rows = within(list).getAllByRole('option')
  // Icons are decorative svgs inside every row.
  expect(rows.every((r) => r.querySelector('svg'))).toBe(true)
  const history = rows.find((r) => /Snapshot history/.test(r.textContent ?? ''))!
  expect(history.textContent).toMatch(/(⌘⇧Z|Ctrl\+Shift\+Z)/)
  // Diagnostics are not mixed in with the everyday commands: they come last, under their own heading.
  const headings = [...list.querySelectorAll('div > div.text-fg-3')].map((h) => h.textContent)
  expect(headings.at(-1)).toBe('Diagnostics')
  expect(rows.slice(-2).map((r) => r.textContent)).toEqual([expect.stringContaining('Export Test Diagnostic Report'), expect.stringContaining('Open configuration')])
})

it('[R-DESK-30] Enter never opens a text match left over from the previous words, and the palette starts empty each time', async () => {
  vi.mocked(fake().workspace.search).mockResolvedValue([{ kind: 'concept', id: 'c_02', title: 'Old match', before: '', match: 'x', after: '', at: 0, slug: 'kih' }] as never)
  render(<Actions />)
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const box = await screen.findByPlaceholderText(/Search concepts/)
  fireEvent.change(box, { target: { value: 'pairing' } })
  await screen.findByTestId('body-hit').catch(() => null)
  // A new query is typed: the old match is still on screen (faded) but Enter must not take it.
  vi.mocked(fake().workspace.search).mockImplementation(() => new Promise(() => {}))
  fireEvent.change(box, { target: { value: 'pairing now' } })
  expect(screen.getByTestId("body-hit").closest("button")).toBeDisabled()
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(useLearning.getState().target).toBeNull()
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { BrowserTab } from '../../src/renderer/browser/BrowserTab'
import { setLanguage } from '../../src/renderer/i18n'
import { LedgerView } from '../../src/renderer/source/LedgerView'
import { openRawFile } from '../../src/renderer/source/open'
import { SourcePanel } from '../../src/renderer/source/SourcePanel'
import { Stepper } from '../../src/renderer/source/SourceView'
import { useToasts } from '../../src/renderer/store/toasts'
import type { LedgerState, SourceInfo } from '../../src/shared/sources'
import type { SourceOutline } from '../../src/shared/workspace'
import { fake } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().browser).mockResolvedValue('')
})

const outline = (n: number): SourceOutline => ({
  source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }],
  chunks: Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}_chunk1`, sectionId: 's1', page: i + 1 }))
})
const info = (file: string, note: string): SourceInfo => ({
  file, ledgerProblem: null, judgementsProblem: false,
  resolved: { tier: null, tier_by: 'none', needs_verification: true, out_of_domain: false, doubts: [], note, ledger_match: null, judgement: null }
})

it('[R-BRW-04] retrying a failed load goes to the address that failed, not the page that was showing', async () => {
  render(<BrowserTab root="/ws" id="web_1" rename={() => {}} />)
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://old.example/', title: 'Old' }))
  act(() => fake().emit('browser:update', { id: 'web_1', state: 'failed', failedUrl: 'https://new.example/x' }))
  expect(screen.getByTestId('browser-error')).toHaveTextContent('https://new.example/x')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(fake().browser).toHaveBeenCalledWith(expect.objectContaining({ op: 'go', url: 'https://new.example/x' })))
})

it('[R-BRW-04] "Edit address" on a blocked address keeps the back and forward state of the page behind it', async () => {
  render(<BrowserTab root="/ws" id="web_1" rename={() => {}} />)
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', title: 'A', canGoBack: true, canGoForward: false }))
  act(() => fake().emit('browser:update', { id: 'web_1', state: 'blocked' }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit address' }))
  expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
})

it('[R-ING-26] in the contents list, Up from the first entry returns to the filter, and "no match" can be cleared from where it is said', async () => {
  const user = userEvent.setup()
  render(<Stepper outline={outline(20)} chunkId="p1_chunk1" go={() => {}} />)
  await user.click(screen.getByTestId('source-position'))
  const filter = screen.getByRole('textbox', { name: 'Filter…' })
  await user.keyboard('{ArrowDown}{ArrowUp}')
  expect(filter).toHaveFocus()
  await user.type(filter, 'zzz')
  expect(screen.getByTestId('source-nomatch')).toHaveAttribute('role', 'status')
  await user.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(filter).toHaveValue('')
  expect(screen.queryByTestId('source-nomatch')).toBeNull()
})

it('[R-SRC-05] a slow answer for the file left behind does not overwrite the file now shown', async () => {
  let slow!: (v: SourceInfo) => void
  vi.mocked(fake().sources.info).mockImplementation((file: string) => (file === 'raw/a.md' ? new Promise((r) => (slow = r)) : Promise.resolve(info(file, 'note for b'))))
  const { rerender } = render(<SourcePanel file="raw/a.md" />)
  rerender(<SourcePanel file="raw/b.md" />)
  await waitFor(() => expect(screen.getByTestId('source-note-preview')).toHaveTextContent('note for b'))
  await act(async () => slow(info('raw/a.md', 'note for a')))
  expect(screen.getByTestId('source-note-preview')).toHaveTextContent('note for b')
})

it('[R-SRC-01] text typed into the add row while it was being saved stays, and is not sent as part of that save', async () => {
  const ledger: LedgerState = { entries: [], problem: null, path: '~/.workbench/sources.yaml' }
  vi.mocked(fake().sources.ledger).mockResolvedValue(ledger)
  let done!: () => void
  vi.mocked(fake().sources.saveLedger).mockImplementation(() => new Promise<void>((r) => (done = r)) as never)
  render(<LedgerView />)
  const match = await screen.findByLabelText('Identity match', { selector: 'input' })
  fireEvent.change(match, { target: { value: 'a.org' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.change(match, { target: { value: 'a.org-and-more' } })
  await waitFor(() => expect(done).toBeTypeOf('function'))
  await act(async () => done())
  expect(match).toHaveValue('a.org-and-more')
})

it('[R-ING-26] opening the same file twice at once asks for its contents once', async () => {
  let resolve!: (o: SourceOutline) => void
  vi.mocked(fake().source.outline).mockImplementation(() => new Promise((r) => (resolve = r)))
  const t = ((k: string) => k) as never
  const first = openRawFile('raw/a.md', 'a.md', { indexed: true, busy: false, t })
  const second = openRawFile('raw/a.md', 'a.md', { indexed: true, busy: false, t })
  resolve(outline(1))
  await Promise.all([first, second])
  expect(fake().source.outline).toHaveBeenCalledTimes(1)
})

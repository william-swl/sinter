import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { LedgerView } from '../../src/renderer/source/LedgerView'
import { LinksView } from '../../src/renderer/source/LinksView'
import { useToasts } from '../../src/renderer/store/toasts'
import { SourcePanel } from '../../src/renderer/source/SourcePanel'
import type { LedgerState, SourceInfo } from '../../src/shared/sources'
import { fake } from './fake-sinter'

const ledger = (over: Partial<LedgerState> = {}): LedgerState => ({
  entries: [{ match: 'nature.com', tier: 'primary', domains: ['biology'] }],
  problem: null,
  path: '~/.workbench/sources.yaml',
  ...over
})
const info = (over: Partial<SourceInfo['resolved']> = {}): SourceInfo => ({
  file: 'raw/report.md',
  ledgerProblem: null, judgementsProblem: false,
  resolved: { tier: null, tier_by: 'none', needs_verification: true, out_of_domain: false, doubts: [], note: '', ledger_match: null, judgement: null, ...over }
})

beforeEach(async () => {
  await setLanguage('en')
})

it('[R-SRC-01] the ledger lists entries, adds one and shows an error with the last valid ledger kept', async () => {
  vi.mocked(fake().sources.ledger).mockResolvedValue(ledger())
  render(<LedgerView />)
  expect(await screen.findAllByTestId('ledger-row')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Identity match', { selector: 'input' }), { target: { value: 'arxiv.org' } })
  fireEvent.change(screen.getByLabelText('Authorized domains', { selector: 'input[placeholder]' }), { target: { value: 'physics, cs' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() =>
    expect(fake().sources.saveLedger).toHaveBeenCalledWith([
      { match: 'nature.com', tier: 'primary', domains: ['biology'] },
      { match: 'arxiv.org', tier: 'primary', domains: ['physics', 'cs'] }
    ])
  )
  act(() => fake().emit('sources:ledgerChanged', ledger({ problem: { line: 14, message: 'tier must be one of primary' } })))
  expect(await screen.findByTestId('ledger-problem')).toHaveTextContent('Line 14: tier must be one of primary. The last valid ledger (1 sources) stays active until the file is fixed.')
  fireEvent.click(within(screen.getAllByTestId('ledger-row')[0]!).getByRole('button', { name: 'Delete' }))
  fireEvent.click(within(screen.getAllByTestId('ledger-row')[0]!).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenLastCalledWith([]))
})

it('[R-SRC-02] the source panel shows where the tier comes from and saves a manual choice and doubts', async () => {
  vi.mocked(fake().sources.info).mockResolvedValue(info({ tier: 'primary', tier_by: 'ledger', needs_verification: false, ledger_match: 'nature.com' }))
  vi.mocked(fake().sources.setJudgement).mockResolvedValue(info({ tier: 'secondary', tier_by: 'manual', needs_verification: false }))
  render(<SourcePanel file="raw/report.md" />)
  expect(await screen.findByTestId('source-tier-state')).toHaveTextContent('Primary · ledger: nature.com')
  // The panel is one line until "Edit judgement" opens the controls.
  expect(screen.queryByLabelText('Tier')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Edit judgement' }))
  fireEvent.change(screen.getByLabelText('Tier'), { target: { value: 'secondary' } })
  await waitFor(() => expect(fake().sources.setJudgement).toHaveBeenCalledWith('raw/report.md', { tier: 'secondary' }))
  await waitFor(() => expect(screen.getByTestId('source-tier-state')).toHaveTextContent('Secondary · set by you'))
  fireEvent.click(screen.getByRole('button', { name: 'Data missing' }))
  await waitFor(() => expect(fake().sources.setJudgement).toHaveBeenLastCalledWith('raw/report.md', { doubts: ['data_missing'] }))
})

it('[R-SRC-02] an undecided source asks for verification, and a missing index shows nothing', async () => {
  vi.mocked(fake().sources.info).mockResolvedValue(info({ out_of_domain: true }))
  const { unmount } = render(<SourcePanel file="raw/report.md" />)
  expect(await screen.findByTestId('source-tier-state')).toHaveTextContent('Needs verification')
  expect(screen.getByText('Out of domain', { selector: 'span.rounded-full' })).toBeVisible()
  unmount()
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('not indexed'))
  render(<SourcePanel file="raw/new.md" />)
  await waitFor(() => expect(fake().sources.info).toHaveBeenCalledTimes(2))
  expect(screen.queryByTestId('source-panel')).toBeNull()
})

it('[R-SRC-04][R-SRC-05] links start unselected with no request, and only the selected ones are fetched', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  vi.mocked(fake().sources.links).mockResolvedValue([
    { url: 'https://doi.example/1', kind: 'web', places: [{ type: 'paragraph', index: '3' }, { type: 'footnote', index: '2' }, { type: 'reference', index: '7' }] },
    { url: 'https://arxiv.example/a.pdf', kind: 'pdf', places: [{ type: 'reference', index: '2' }] }
  ])
  render(<LinksView file="raw/report.md" />)
  const rows = await screen.findAllByTestId('link-row')
  expect(rows).toHaveLength(2)
  expect(screen.getByTestId('links-note')).toHaveTextContent('No request has been made')
  expect(rows[0]).toHaveTextContent('Web page · Appears at ¶3 · footnote 2 · refs 7 · 3 places merged')
  expect(rows[1]).toHaveTextContent('PDF · Appears at refs 2')
  expect(screen.getByRole('button', { name: 'Fetch selected' })).toBeDisabled()
  expect(fake().sources.fetchLinks).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('https://arxiv.example/a.pdf'))
  fireEvent.click(screen.getByRole('button', { name: 'Fetch 1 selected' }))
  await waitFor(() => expect(fake().sources.fetchLinks).toHaveBeenCalledWith('raw/report.md', ['https://arxiv.example/a.pdf']))
})

it('[R-SRC-05] no more than 20 links can be selected for one fetch', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const urls = Array.from({ length: 21 }, (_, i) => `https://refs.example/${i}`)
  vi.mocked(fake().sources.links).mockResolvedValue(urls.map((url) => ({ url, kind: 'web' as const, places: [{ type: 'reference' as const, index: '1' }] })))
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  for (const url of urls.slice(0, 20)) fireEvent.click(screen.getByLabelText(url))
  expect(screen.getByLabelText(urls[20]!)).toBeDisabled()
  expect(screen.getByLabelText(urls[0]!)).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Fetch 20 selected' })).toBeEnabled()
})

it('[R-SRC-05] progress shows readable, login wall, cross-site candidate and failure with retry; cancel is offered while running', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const links = [
    { url: 'https://a.example/ok', kind: 'web' as const, places: [] },
    { url: 'https://a.example/wall', kind: 'web' as const, places: [] },
    { url: 'https://a.example/gone', kind: 'web' as const, places: [] },
    { url: 'https://doi.example/x', kind: 'web' as const, places: [] }
  ]
  vi.mocked(fake().sources.links).mockResolvedValue(links)
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  act(() =>
    fake().emit('sources:linksProgress', {
      file: 'raw/report.md',
      results: [
        { url: 'https://a.example/ok', state: 'done', saved: 'raw/a-example-ok.html' },
        { url: 'https://a.example/wall', state: 'login_required', detail: '401' },
        { url: 'https://a.example/gone', state: 'failed', detail: '404' },
        { url: 'https://doi.example/x', state: 'cross_site', candidate: 'https://publisher.example/x' }
      ]
    })
  )
  const states = screen.getAllByTestId('link-state').map((e) => e.textContent)
  expect(states[0]).toContain('Readable · saved to raw/')
  expect(states[1]).toContain('Login wall — open it manually')
  expect(states[2]).toContain('Failed · 404')
  expect(states[3]).toContain('Redirected to another site')
  expect(screen.getByTestId('links-note')).toHaveTextContent('Only the links you selected are requested')
  fireEvent.click(within(screen.getByTestId('links-view').querySelector('ul')!).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(fake().sources.fetchLinks).toHaveBeenCalledWith('raw/report.md', ['https://a.example/gone']))
  act(() => fake().emit('sources:linksProgress', { file: 'raw/other.md', results: [{ url: 'https://a.example/ok', state: 'failed' }] }))
  expect(screen.getAllByTestId('link-state')[0]).toHaveTextContent('Readable')
  act(() => fake().emit('sources:linksProgress', { file: 'raw/report.md', results: [{ url: 'https://a.example/ok', state: 'fetching' }] }))
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel all' }))
  expect(fake().sources.cancelLinks).toHaveBeenCalled()
})

it('[R-SRC-05] “Select first N” picks the first links not fetched yet, never more than one request may carry; “Clear selection” empties it', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const urls = Array.from({ length: 25 }, (_, i) => `https://refs.example/${i}`)
  vi.mocked(fake().sources.links).mockResolvedValue(urls.map((url) => ({ url, kind: 'web' as const, places: [{ type: 'reference' as const, index: '1' }] })))
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  fireEvent.click(screen.getByRole('button', { name: 'Select first 20' }))
  expect(screen.getByRole('button', { name: 'Fetch 20 selected' })).toBeEnabled()
  expect(screen.getByLabelText(urls[19]!)).toBeChecked()
  expect(screen.getByLabelText(urls[20]!)).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(screen.getByRole('button', { name: 'Fetch selected' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Clear selection' })).toBeDisabled()
})

it('[R-SRC-05] after a fetch the fetched links are no longer selected, so the next click cannot fetch them again; failed ones stay selected', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const urls = ['https://a.example/ok', 'https://a.example/bad']
  vi.mocked(fake().sources.links).mockResolvedValue(urls.map((url) => ({ url, kind: 'web' as const, places: [{ type: 'reference' as const, index: '1' }] })))
  vi.mocked(fake().sources.fetchLinks).mockResolvedValue([
    { url: urls[0]!, state: 'done', saved: 'raw/a-ok.md' },
    { url: urls[1]!, state: 'failed', detail: '404' },
    { url: 'https://earlier.example/', state: 'failed' }
  ])
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  fireEvent.click(screen.getByRole('button', { name: 'Select first 2' }))
  fireEvent.click(screen.getByRole('button', { name: 'Fetch 2 selected' }))
  await waitFor(() => expect(screen.getByLabelText(urls[0]!)).not.toBeChecked())
  expect(screen.getByLabelText(urls[1]!)).toBeChecked()
  expect(screen.getByRole('button', { name: 'Fetch 1 selected' })).toBeEnabled()
})

it('[R-DESK-12] the source panel starts as a single summary line with the grade, field and doubt count; a failed save says so and shows what is really stored', async () => {
  vi.mocked(fake().sources.info).mockResolvedValue(info({ tier: 'secondary', tier_by: 'manual', needs_verification: false, doubts: ['data_missing', 'hint_only'], judgement: { tier: 'secondary', domain: 'immunology', updated_at: 't' } as never }))
  vi.mocked(fake().sources.setJudgement).mockRejectedValue(new Error('disk full'))
  render(<SourcePanel file="raw/report.md" />)
  expect(await screen.findByTestId('source-tier-state')).toHaveTextContent('Secondary')
  expect(screen.getByTestId('source-panel')).toHaveTextContent('immunology')
  expect(screen.getByTestId('source-doubts')).toHaveTextContent('2 doubts')
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Edit judgement' }))
  fireEvent.click(screen.getByRole('button', { name: 'Data missing' }))
  await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'The judgement could not be saved' }))
  await waitFor(() => expect(fake().sources.info).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(screen.queryByRole('button', { name: 'Data missing' })).not.toBeInTheDocument()
})

it('[R-SRC-05] a page over the size limit names the limit and offers the browser instead of a retry', async () => {
  vi.mocked(fake().sources.links).mockResolvedValue([{ url: 'https://a.example/gone', kind: 'web' as const, places: [] }])
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  act(() => fake().emit('sources:linksProgress', { file: 'raw/report.md', results: [{ url: 'https://a.example/gone', state: 'failed', detail: 'too_large' }] }))
  const state = screen.getAllByTestId('link-state')[0]!
  expect(state).toHaveTextContent('Larger than 15 MiB')
  expect(within(state).getByRole('button', { name: /browser/i })).toBeInTheDocument()
  expect(within(state).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
})

it('[R-SRC-01] a rule that could not be saved is not cleared from the form', async () => {
  vi.mocked(fake().sources.ledger).mockResolvedValue(ledger())
  vi.mocked(fake().sources.saveLedger).mockRejectedValueOnce(new Error('disk'))
  render(<LedgerView />)
  await screen.findAllByTestId('ledger-row')
  const match = screen.getByLabelText('Identity match', { selector: 'input' })
  fireEvent.change(match, { target: { value: 'arxiv.org' } })
  fireEvent.change(screen.getByLabelText('Authorized domains', { selector: 'input[placeholder]' }), { target: { value: 'physics' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenCalled())
  const { useToasts } = await import('../../src/renderer/store/toasts')
  await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.title === 'Could not save the ledger')).toBe(true))
  expect(match).toHaveValue('arxiv.org')
  expect(screen.getByLabelText('Authorized domains', { selector: 'input[placeholder]' })).toHaveValue('physics')
})

it('[R-SRC-05] retrying one link keeps the other ticked links ticked, and a fetch that fails altogether says so', async () => {
  const links = [
    { url: 'https://a.example/one', kind: 'web' as const, places: [] },
    { url: 'https://a.example/two', kind: 'web' as const, places: [] },
    { url: 'https://a.example/three', kind: 'web' as const, places: [] }
  ]
  vi.mocked(fake().sources.links).mockResolvedValue(links)
  vi.mocked(fake().sources.fetchLinks).mockResolvedValueOnce([{ url: 'https://a.example/one', state: 'done', saved: 'raw/one.md' }])
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  act(() => fake().emit('sources:linksProgress', { file: 'raw/report.md', results: [{ url: 'https://a.example/one', state: 'failed', detail: '404' }] }))
  const boxes = screen.getAllByRole('checkbox')
  fireEvent.click(boxes[1]!)
  fireEvent.click(boxes[2]!)
  fireEvent.click(within(screen.getByTestId('links-view').querySelector('ul')!).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(fake().sources.fetchLinks).toHaveBeenCalledWith('raw/report.md', ['https://a.example/one']))
  await waitFor(() => expect(screen.getByRole('button', { name: /Fetch 2/ })).toBeEnabled())
  expect(screen.getAllByRole('checkbox')[1]).toBeChecked()
  expect(screen.getAllByRole('checkbox')[2]).toBeChecked()
  const { useToasts } = await import('../../src/renderer/store/toasts')
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().sources.fetchLinks).mockRejectedValueOnce(new Error('down'))
  fireEvent.click(screen.getByRole('button', { name: /Fetch 2/ }))
  await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.title.includes('Could not fetch'))).toBe(true))
  expect(screen.getAllByRole('checkbox')[1]).toBeChecked()
})

it('[R-SRC-01] the ledger says it is loading, offers a retry when it cannot be read, keeps typed domains when saving fails, and says when it is empty', async () => {
  vi.mocked(fake().sources.ledger).mockRejectedValueOnce(new Error('x')).mockResolvedValue(ledger())
  render(<LedgerView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  const row = (await screen.findAllByTestId('ledger-row'))[0]!
  const domains = within(row).getByLabelText(/Authorized domains/)
  vi.mocked(fake().sources.saveLedger).mockRejectedValueOnce(new Error('disk'))
  fireEvent.change(domains, { target: { value: 'chem' } })
  fireEvent.keyDown(domains, { key: 'Enter' })
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenCalledWith([{ match: 'nature.com', tier: 'primary', domains: ['biology', 'chem'] }]))
  // The tag is not lost when the save fails: it stays typed in the box.
  await waitFor(() => expect(domains).toHaveValue('chem'))
  // A new entry is not sent twice while the first save is on its way.
  let finish!: () => void
  vi.mocked(fake().sources.saveLedger).mockImplementationOnce(() => new Promise<void>((r) => (finish = r)))
  fireEvent.change(screen.getByLabelText('Identity match', { selector: 'input' }), { target: { value: 'x.org' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  await act(async () => finish())
  vi.mocked(fake().sources.ledger).mockResolvedValue(ledger({ entries: [] }))
  act(() => fake().emit('sources:ledgerChanged', ledger({ entries: [] })))
  expect(await screen.findByText('No entries yet. Add one below.')).toBeInTheDocument()
})

it('[R-SRC-02] the judgement panel saves one change at a time, keeps text being typed, saves on Enter once, restores on Escape and can retry a failed load', async () => {
  vi.mocked(fake().sources.info).mockRejectedValueOnce(new Error('x')).mockResolvedValue(info({ tier: 'primary', tier_by: 'ledger', needs_verification: false }))
  let calls = 0
  const done: Array<() => void> = []
  vi.mocked(fake().sources.setJudgement).mockImplementation(
    () =>
      new Promise((resolve) => {
        const n = ++calls
        done.push(() => resolve(info({ doubts: n === 1 ? ['data_missing'] : ['data_missing', 'conflict_of_interest'] })))
      })
  )
  render(<SourcePanel file="raw/report.md" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit judgement' }))
  fireEvent.click(screen.getByRole('button', { name: 'Data missing' }))
  fireEvent.click(screen.getByRole('button', { name: 'Conflict of interest' }))
  await waitFor(() => expect(calls).toBe(1))
  await new Promise((r) => setTimeout(r, 20))
  expect(calls).toBe(1)
  await act(async () => done[0]!())
  await waitFor(() => expect(calls).toBe(2))
  expect(vi.mocked(fake().sources.setJudgement).mock.calls[1]![1]).toEqual({ doubts: ['data_missing', 'conflict_of_interest'] })
  await act(async () => done[1]!())
  const domain = screen.getByLabelText('Domain', { selector: 'input' })
  fireEvent.change(domain, { target: { value: 'chem' } })
  fireEvent.keyDown(domain, { key: 'Escape' })
  expect(domain).toHaveValue('')
  fireEvent.change(domain, { target: { value: 'chem' } })
  fireEvent.keyDown(domain, { key: 'Enter' })
  fireEvent.blur(domain)
  await waitFor(() => expect(calls).toBe(3))
  await new Promise((r) => setTimeout(r, 20))
  expect(calls).toBe(3)
})

it('[R-SRC-04] the links page says it is loading, offers a retry when the links cannot be read, and locks single retries while a fetch runs', async () => {
  vi.mocked(fake().sources.links).mockRejectedValueOnce(new Error('x')).mockResolvedValue([{ url: 'https://a.example/one', kind: 'web', places: [] }])
  render(<LinksView file="raw/report.md" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await screen.findAllByTestId('link-row')
  act(() => fake().emit('sources:linksProgress', { file: 'raw/report.md', results: [{ url: 'https://a.example/one', state: 'failed', detail: '404' }, { url: 'https://a.example/two', state: 'fetching' }] }))
  expect(within(screen.getByTestId('links-view').querySelector('ul')!).getByRole('button', { name: 'Retry' })).toBeDisabled()
})

it('[R-SRC-05] every link can be opened in the browser or copied; a fetched one can be ingested or viewed; filters narrow by type and state', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const links = [
    { url: 'https://a.example/ok', kind: 'web' as const, places: [] },
    { url: 'https://a.example/paper.pdf', kind: 'pdf' as const, places: [] },
    { url: 'https://a.example/gone', kind: 'web' as const, places: [] }
  ]
  vi.mocked(fake().sources.links).mockResolvedValue(links)
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  fireEvent.click(screen.getByRole('button', { name: 'Copy link https://a.example/ok' }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://a.example/ok'))
  expect(screen.getByRole('button', { name: 'Open in browser https://a.example/ok' })).toBeInTheDocument()
  act(() =>
    fake().emit('sources:linksProgress', {
      file: 'raw/report.md',
      results: [
        { url: 'https://a.example/ok', state: 'done', saved: 'raw/a-example-ok.md' },
        { url: 'https://a.example/gone', state: 'failed', detail: '404' }
      ]
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Ingest now' }))
  expect(fake().ingest.file).toHaveBeenCalledWith('raw/a-example-ok.md')
  expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'PDF' }))
  expect(screen.getAllByTestId('link-row')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Any type' }))
  fireEvent.click(screen.getByRole('button', { name: 'Needs attention' }))
  expect(screen.getAllByTestId('link-row')).toHaveLength(1)
  expect(screen.getByTestId('link-row')).toHaveTextContent('/gone')
})

it('[R-SRC-01] a ledger row edits its match and its domain tags in place, warns about a repeated match, and the list can be searched', async () => {
  vi.mocked(fake().sources.ledger).mockResolvedValue(
    ledger({
      entries: [
        { match: 'nature.com', tier: 'primary', domains: ['biology'] },
        { match: 'arxiv.org', tier: 'secondary', domains: [] },
        { match: 'arxiv.org', tier: 'primary', domains: ['physics'] }
      ]
    })
  )
  render(<LedgerView />)
  const rows = await screen.findAllByTestId('ledger-row')
  expect(rows).toHaveLength(3)
  // The file's absolute path is in a tooltip, not on the page; a repeated match is flagged on both rows.
  expect(screen.queryByText('~/.workbench/sources.yaml')).not.toBeInTheDocument()
  expect(screen.getAllByTestId('ledger-duplicate')).toHaveLength(2)
  // Editing the match saves on Enter; Escape puts the saved one back.
  const match = within(rows[0]!).getByLabelText(/Identity match/)
  fireEvent.change(match, { target: { value: 'nature.org' } })
  fireEvent.keyDown(match, { key: 'Enter' })
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ match: 'nature.org', domains: ['biology'] })])))
  fireEvent.change(match, { target: { value: 'oops' } })
  fireEvent.keyDown(match, { key: 'Escape' })
  expect(match).toHaveValue('nature.com')
  // A domain tag is added with Enter and removed with its ×.
  const tags = within(rows[1]!).getByLabelText(/Authorized domains/)
  fireEvent.change(tags, { target: { value: 'cs' } })
  fireEvent.keyDown(tags, { key: 'Enter' })
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ match: 'arxiv.org', domains: ['cs'] })])))
  // Each save builds on the one before it (the rename above), however fast the edits come.
  fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Remove biology' }))
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ match: 'nature.org', domains: [] })])))
  // Searching hides the rows that do not match, by match or by domain.
  fireEvent.change(screen.getByLabelText('Search the ledger'), { target: { value: 'physics' } })
  expect(screen.getAllByTestId('ledger-row')).toHaveLength(1)
})

it('[R-SRC-02] a saved change flashes "Saved", and the panel leads to the ledger where the match came from', async () => {
  vi.mocked(fake().sources.info).mockResolvedValue(info({ tier: 'primary', tier_by: 'ledger', needs_verification: false, ledger_match: 'nature.com' }))
  vi.mocked(fake().sources.setJudgement).mockResolvedValue(info({ tier: 'primary', tier_by: 'ledger', needs_verification: false, ledger_match: 'nature.com', doubts: ['conflict_of_interest'] }))
  render(<SourcePanel file="raw/report.md" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit judgement' }))
  fireEvent.click(screen.getByRole('button', { name: 'Conflict of interest' }))
  expect(await screen.findByTestId('source-saved')).toHaveTextContent('Saved')
  fireEvent.click(screen.getByRole('button', { name: 'Manage the source ledger' }))
  const { useLearning } = await import('../../src/renderer/store/learning')
  expect(useLearning.getState().target).toMatchObject({ data: 'ledger' })
})

it('[R-SRC-05] selects a visible range and drops missing links on refresh', async () => {
  const file = 'raw/report.md'
  const links = [1,2,3].map(i => ({ url: 'https://a.example/' + i, kind: 'web' as const, places: [] }))
  vi.mocked(fake().sources.links).mockResolvedValueOnce(links).mockResolvedValue(links.slice(1))
  render(<LinksView file={file} />)
  const boxes = await screen.findAllByRole('checkbox')
  fireEvent.click(boxes[0]!)
  fireEvent.click(boxes[2]!, { shiftKey: true })
  expect(boxes[1]).toBeChecked()
  await act(async () => fake().emit('sources:linksProgress', { file, results: [{ url: links[0]!.url, state: 'cross_site', candidate: 'https://b.example' }] }))
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  expect(screen.queryByTestId('links-hidden-selected')).toBeNull()
})

it('[R-SRC-01] a deletion preserves the neighboring row and its draft', async () => {
  const a = ledger().entries[0]!
  const b = { ...a, match: 'b.example' }
  vi.mocked(fake().sources.ledger).mockResolvedValue(ledger({ entries: [a,b] }))
  vi.mocked(fake().sources.saveLedger).mockImplementationOnce(async () => fake().emit('sources:ledgerChanged', ledger({ entries: [b] })))
  render(<LedgerView />)
  const [first, second] = await screen.findAllByTestId('ledger-row')
  const input = within(second!).getByLabelText(/Identity match/)
  fireEvent.change(input, { target: { value: 'draft' } })
  for (let n = 0; n < 2; n++) fireEvent.click(within(first!).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.getByTestId('ledger-row')).toBe(second))
  expect(input).toHaveValue('draft')
})

it('[R-SRC-05] Shift+click on a link row ticks a range without dragging a text selection along', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const urls = ['https://a.example/1', 'https://a.example/2', 'https://a.example/3']
  vi.mocked(fake().sources.links).mockResolvedValue(urls.map((url) => ({ url, kind: 'web' as const, places: [] })))
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  const label = screen.getByLabelText(urls[0]!).closest('label')!
  // The row cannot be text-selected at all, so a shift-click has nothing to drag along, and the mouse-down is left alone (the box still takes focus).
  expect(label).toHaveClass('select-none')
  expect(fireEvent.mouseDown(label, { shiftKey: true })).toBe(true)
})

it('[R-SRC-05] links that cannot be fetched again (login wall, other site, too large) are not offered by “Select first N”', async () => {
  vi.mocked(fake().sources.info).mockRejectedValue(new Error('x'))
  const urls = ['https://a.example/wall', 'https://a.example/site', 'https://a.example/big', 'https://a.example/next']
  vi.mocked(fake().sources.links).mockResolvedValue(urls.map((url) => ({ url, kind: 'web' as const, places: [{ type: 'reference' as const, index: '1' }] })))
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  act(() =>
    fake().emit('sources:linksProgress', {
      file: 'raw/report.md',
      results: [
        { url: urls[0]!, state: 'login_required', detail: '401' },
        { url: urls[1]!, state: 'cross_site', candidate: 'https://b.example/' },
        { url: urls[2]!, state: 'failed', detail: 'too_large' }
      ]
    })
  )
  expect(screen.getByRole('button', { name: 'Select first 1' })).toBeEnabled()
})

it('[R-SRC-01] two removals in quick succession each take the row that was clicked', async () => {
  vi.mocked(fake().sources.ledger).mockResolvedValue(
    ledger({
      entries: [
        { match: 'a.com', tier: 'primary', domains: [] },
        { match: 'b.com', tier: 'primary', domains: [] },
        { match: 'c.com', tier: 'primary', domains: [] }
      ]
    })
  )
  vi.mocked(fake().sources.saveLedger).mockImplementation(() => new Promise((r) => setTimeout(r, 20)) as never)
  render(<LedgerView />)
  const rows = await screen.findAllByTestId('ledger-row')
  for (const row of [rows[0]!, rows[2]!]) for (let n = 0; n < 2; n++) fireEvent.click(within(row).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().sources.saveLedger).toHaveBeenCalledTimes(2))
  expect(fake().sources.saveLedger).toHaveBeenLastCalledWith([expect.objectContaining({ match: 'b.com' })])
})

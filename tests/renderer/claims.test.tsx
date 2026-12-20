import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { ClaimDraftDialog } from '../../src/renderer/claims/ClaimDraftDialog'
import { useClaimDraft } from '../../src/renderer/claims/draft'
import { discard, draftIds, guard, useDrafts } from '../../src/renderer/editor/drafts'
import { DraftPrompt } from '../../src/renderer/editor/ConceptEditor'
import { ClaimEditor } from '../../src/renderer/claims/ClaimEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { ClaimDoc, ClaimDraft } from '../../src/shared/claims'
import { fake, sampleView } from './fake-sinter'

const doc = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1',
  title: 'Knobs drive pairing',
  status: 'hypothesis',
  related_concepts: ['c_02'],
  related_raw: ['raw/01.pdf'],
  evidence_light: 'yellow',
  rigor_light: 'untested',
  impact_alert: true,
  updated_at: 't',
  body: '## Claim\n\nKnobs.\n',
  hash: 'h1',
  ...over
})
const draft = (over: Partial<ClaimDraft> = {}): ClaimDraft => ({
  title: 'Knob and cavity',
  claim: 'The CH3 interface pairs by shape.',
  scope: 'IgG1',
  failure_conditions: ['A shape-blind design pairs as well.', 'Homodimer above 30%.'],
  evidence: ['[^raw/a.md#s1_chunk2]'],
  related_raw: ['raw/a.md'],
  unresolved: ['[^raw/gone.pdf#p9_chunk1]'],
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useClaimDraft.setState({ request: null })
  useWorkspace.setState({ ready: false, view: null, recent: [], providers: null, traceId: null })
  useLearning.setState({ target: null, active: null })
})

describe('claim editor', () => {
  it('[R-CLM-04] shows the lights in words, saves edited words with the read hash and changes status only by the person’s choice', async () => {
    vi.mocked(fake().claims.read).mockResolvedValue(doc())
    vi.mocked(fake().claims.update).mockResolvedValue('ok')
    vi.mocked(fake().claims.setStatus).mockResolvedValue('ok')
    render(<ClaimEditor id="cl_1" />)
    expect((await screen.findAllByTestId('lamp-evidence'))[0]).toHaveTextContent('Evidence: yellow')
    expect(screen.getAllByTestId('lamp-rigor')[0]).toHaveTextContent('Rigor: untested')
    expect(screen.getByText(/impact/)).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Status' }) ?? screen.getByLabelText('Status')).toHaveAttribute('title', 'Only you can change this. Lights, alerts and suggestions never do.')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Knobs matter' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() =>
      expect(fake().claims.update).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1', title: 'Knobs matter', body: '## Claim\n\nKnobs.\n', related_concepts: ['c_02'], related_raw: ['raw/01.pdf'] })
    )
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'contested' } })
    await waitFor(() => expect(fake().claims.setStatus).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1', status: 'contested' }))
    const options = [...(screen.getByLabelText('Status') as HTMLSelectElement).options].map((o) => o.value)
    expect(options).toEqual(['hypothesis', 'contested', 'supported_conditional', 'falsified'])
  })

  it('[R-CLM-04][R-CLM-06] a save the file rejects is reported and a changed file offers a reload instead of being merged', async () => {
    vi.mocked(fake().claims.read).mockResolvedValue(doc({ impact_alert: false }))
    vi.mocked(fake().claims.update).mockResolvedValue('conflict')
    render(<ClaimEditor id="cl_1" />)
    await screen.findByTestId('claim-editor')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'my edit' } })
    vi.mocked(fake().claims.read).mockResolvedValue(doc({ hash: 'h2', body: 'changed elsewhere', impact_alert: false }))
    act(() => useWorkspace.setState({ view: sampleView() }))
    expect(await screen.findByTestId('claim-conflict')).toBeVisible()
    expect(screen.getByLabelText('Markdown')).toHaveValue('my edit')
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Load disk version' }))
    fireEvent.click(within(screen.getByTestId('discard-ask')).getByRole('button', { name: 'Load disk version' }))
    await waitFor(() => expect(screen.getByLabelText('Markdown')).toHaveValue('changed elsewhere'))
  })
})

describe('claim drafts and the unsaved-text guard', () => {
  beforeEach(() => {
    useDrafts.setState({ notes: {}, claims: {}, confirm: undefined })
    useWorkspace.setState({ view: sampleView() })
  })

  it('[R-DESK-07] unsaved claim text is a draft the guard knows about; saving or reloading clears it', async () => {
    vi.mocked(fake().claims.read).mockResolvedValue(doc())
    vi.mocked(fake().claims.update).mockResolvedValue('ok')
    render(<ClaimEditor id="cl_1" />)
    await screen.findByTestId('claim-editor')
    expect(draftIds()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'half written' } })
    expect(draftIds()).toEqual(['cl_1'])
    expect(useDrafts.getState().claims.cl_1).toMatchObject({ hash: 'h1', body: 'half written', title: 'Knobs drive pairing' })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(draftIds()).toEqual([]))
  })

  it('[R-DESK-07] closing, switching project or quitting asks first; the prompt can save the claim, discard it or cancel', async () => {
    vi.mocked(fake().claims.update).mockResolvedValue('ok')
    useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'Knob claim', body: 'edited', related_concepts: ['c_02'], related_raw: [] } } })
    render(<DraftPrompt />)
    let answer: boolean | undefined
    const asked = guard(['cl_1']).then((ok) => (answer = ok))
    expect(await screen.findByText('Knob claim')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await asked
    expect(answer).toBe(false)
    expect(draftIds()).toEqual(['cl_1'])
    const again = guard().then((ok) => (answer = ok))
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await again
    expect(fake().claims.update).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1', title: 'Knob claim', body: 'edited', related_concepts: ['c_02'], related_raw: [] })
    expect(answer).toBe(true)
    expect(draftIds()).toEqual([])
    useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'T', body: 'b', related_concepts: [], related_raw: [] } } })
    const third = guard().then((ok) => (answer = ok))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await third
    expect(draftIds()).toEqual([])
    discard(['x'])
  })

  it('[R-DESK-07] a claim that cannot be saved from the prompt keeps the draft and the prompt answers “no”', async () => {
    vi.mocked(fake().claims.update).mockResolvedValue('conflict')
    useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'old', title: 'T', body: 'b', related_concepts: [], related_raw: [] } } })
    render(<DraftPrompt />)
    let answer: boolean | undefined
    const asked = guard().then((ok) => (answer = ok))
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Go to tab' }))
    await asked
    expect(answer).toBe(false)
    expect(draftIds()).toEqual(['cl_1'])
  })

  it('[R-DESK-07] on a conflict the claim can be compared, overwritten against the file’s current version, or reloaded', async () => {
    vi.mocked(fake().claims.read).mockResolvedValue(doc({ hash: 'h2', body: 'changed elsewhere' }))
    vi.mocked(fake().claims.update).mockResolvedValue('ok')
    useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'Knob claim', body: 'my edit', related_concepts: [], related_raw: [] } } })
    render(<ClaimEditor id="cl_1" />)
    const bar = await screen.findByTestId('claim-conflict')
    fireEvent.click(within(bar).getByRole('button', { name: 'Compare' }))
    expect(screen.getByTestId('conflict-diff')).toHaveTextContent('− changed elsewhere')
    expect(screen.getByTestId('conflict-diff')).toHaveTextContent('+ my edit')
    fireEvent.click(within(bar).getByRole('button', { name: 'Overwrite with my version' }))
    await waitFor(() => expect(fake().claims.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'cl_1', hash: 'h2', body: 'my edit' })))
    await waitFor(() => expect(draftIds()).toEqual([]))
  })

  it('[R-DESK-07] related concepts and files are picked, not typed', async () => {
    vi.mocked(fake().claims.read).mockResolvedValue(doc())
    render(<ClaimEditor id="cl_1" />)
    await screen.findByTestId('claim-editor')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const concepts = screen.getByTestId('related-concepts')
    expect(within(concepts).getAllByText('Chain pairing').length).toBeGreaterThan(0)
    fireEvent.focus(within(concepts).getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'Core architecture' }).querySelector('button')!)
    expect(useDrafts.getState().claims.cl_1!.related_concepts).toEqual(['c_02', 'c_01'])
    fireEvent.change(within(concepts).getByRole('combobox'), { target: { value: 'zzz' } })
    expect(screen.getByText('No match')).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('related-raw')).getByRole('button', { name: 'Remove 01.pdf' }))
    expect(useDrafts.getState().claims.cl_1!.related_raw).toEqual([])
  })
})

describe('claim draft dialog', () => {
  it('[R-CLM-05] shows a suggestion, nothing is ticked, only ticked conditions are sent, evidence is what the text had', async () => {
    vi.mocked(fake().claims.draft).mockResolvedValue(draft())
    vi.mocked(fake().claims.create).mockResolvedValue({ id: 'cl_new', file: 'claims/knob.md' })
    useWorkspace.setState({ view: sampleView() })
    render(<ClaimDraftDialog />)
    expect(screen.queryByTestId('claim-draft')).toBeNull()
    act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
    expect(await screen.findByDisplayValue('Knob and cavity')).toBeVisible()
    expect(fake().claims.draft).toHaveBeenCalledWith({ origin: 'reply', text: 'answer' })
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes.slice(0, 2).every((b) => !(b as HTMLInputElement).checked)).toBe(true)
    expect(screen.getByTestId('draft-evidence')).toHaveTextContent('[^raw/a.md#s1_chunk2]')
    expect(screen.getByRole('alert')).toHaveTextContent('[^raw/gone.pdf#p9_chunk1]')
    fireEvent.click(screen.getByLabelText('Homodimer above 30%.'))
    fireEvent.change(screen.getByDisplayValue('Knob and cavity'), { target: { value: 'My title' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create claim (hypothesis)' }))
    await waitFor(() =>
      expect(fake().claims.create).toHaveBeenCalledWith({
        title: 'My title',
        claim: 'The CH3 interface pairs by shape.',
        scope: 'IgG1',
        evidence: ['[^raw/a.md#s1_chunk2]'],
        failure_conditions: ['Homodimer above 30%.'],
        related_concepts: [],
        related_raw: ['raw/a.md']
      })
    )
    await waitFor(() => expect(screen.queryByTestId('claim-draft')).toBeNull())
  })

  it('[R-CLM-05] a draft that arrives after another workspace was opened is dropped, not shown', async () => {
    let arrive!: (d: ReturnType<typeof draft>) => void
    vi.mocked(fake().claims.draft).mockImplementation(() => new Promise((r) => (arrive = r as typeof arrive)))
    useWorkspace.setState({ view: sampleView() })
    render(<ClaimDraftDialog />)
    act(() => useClaimDraft.getState().open({ origin: 'reply', text: 'answer' }))
    await waitFor(() => expect(fake().claims.draft).toHaveBeenCalled())
    act(() => useWorkspace.setState({ view: { ...sampleView(), root: '/elsewhere' } }))
    await act(async () => arrive(draft()))
    expect(screen.queryByDisplayValue('Knob and cavity')).toBeNull()
    expect(screen.queryByTestId('claim-draft')).toBeNull()
  })

  it('[R-CLM-05] a failed draft says so, can be cancelled, and creates nothing', async () => {
    vi.mocked(fake().claims.draft).mockRejectedValue(new Error('no model'))
    render(<ClaimDraftDialog />)
    act(() => useClaimDraft.getState().open({ origin: 'command', text: 'x' }))
    expect(await screen.findByText(/Could not draft a claim/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Create claim (hypothesis)' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('claim-draft')).toBeNull()
    expect(fake().claims.create).not.toHaveBeenCalled()
  })
})

describe('claims in the workbench', () => {
  it('[R-CLM-01][R-CLM-06] the claims section has no rows without claims and lists claims with their status once there are some', async () => {
    fake().state.view = sampleView()
    fake().state.recent = []
    const { unmount } = render(<App />)
    await screen.findByTestId('left-tree')
    expect(within(screen.getByTestId('claims-section')).queryByRole('button', { name: /Knobs/ })).toBeNull()
    unmount()
    useWorkspace.setState({ ready: false, view: null, recent: [], providers: null, traceId: null })
    fake().state.view = sampleView({
      claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'contested', slug: 'knobs', file: 'claims/knobs.md', evidence_light: 'yellow', rigor_light: 'untested', impact_alert: true, related_concepts: [] }]
    })
    render(<App />)
    const section = await screen.findByTestId('claims-section')
    expect(section).toHaveTextContent('Knobs drive pairing')
    expect(section).toHaveTextContent('contested')
    expect(section).toHaveTextContent('⚠')
  })
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClaimEditor } from '../../src/renderer/claims/ClaimEditor'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { Backlinks } from '../../src/renderer/editor/Backlinks'
import { ConceptEditor, DraftPrompt } from '../../src/renderer/editor/ConceptEditor'
import { draftIds, guard, useDrafts } from '../../src/renderer/editor/drafts'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { ClaimDoc } from '../../src/shared/claims'
import type { Note } from '../../src/shared/desktop'
import { fake, sampleView } from './fake-sinter'

const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1',
  title: 'Knobs',
  status: 'hypothesis',
  related_concepts: [],
  related_raw: [],
  evidence_light: 'green',
  rigor_light: 'untested',
  impact_alert: false,
  updated_at: 't',
  body: '## Claim\n\nKnobs.\n',
  hash: 'h1',
  ...over
})
const note: Note = { id: 'c_01', title: 'Core architecture', parent_id: 'root', status: 'mastered', related_raw: [], body: 'Core text.', hash: 'n1' }

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useDrafts.setState({ notes: {}, claims: {}, confirm: undefined })
  useLearning.setState({ target: null, active: null, queue: [] })
  useWorkspace.setState({ view: sampleView() })
  vi.mocked(fake().note).mockResolvedValue(note)
  vi.mocked(fake().change).mockResolvedValue('ok')
})

it('[R-DESK-07] changing the status does not turn a draft into a false conflict, and a save that throws is reported', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.read).mockResolvedValue(claim())
  vi.mocked(fake().claims.setStatus).mockResolvedValue('ok')
  render(<ClaimEditor id="cl_1" />)
  await screen.findByTestId('claim-editor')
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'half written' } })
  vi.mocked(fake().claims.read).mockResolvedValue(claim({ hash: 'h2', status: 'contested' }))
  await user.selectOptions(screen.getByLabelText('Status'), 'contested')
  await waitFor(() => expect(useDrafts.getState().claims.cl_1?.hash).toBe('h2'))
  expect(screen.queryByTestId('claim-conflict')).not.toBeInTheDocument()
  vi.mocked(fake().claims.update).mockRejectedValueOnce(new Error('x'))
  await user.click(screen.getAllByRole('button', { name: /^Save/ })[0]!)
  await waitFor(() => expect(useToasts.getState().toasts.map((x) => x.title)).toContain('The claim could not be saved.'))
  expect(draftIds()).toEqual(['cl_1'])
  expect(screen.getAllByRole('button', { name: /^Save/ })[0]).toBeEnabled()
})

it('[R-DESK-07] a status change that fails is reported and the choice goes back', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.read).mockResolvedValue(claim())
  vi.mocked(fake().claims.setStatus).mockRejectedValueOnce(new Error('x'))
  render(<ClaimEditor id="cl_1" />)
  await screen.findByTestId('claim-editor')
  await user.selectOptions(screen.getByLabelText('Status'), 'falsified')
  await waitFor(() => expect(useToasts.getState().toasts.map((x) => x.title)).toContain('The status could not be changed.'))
  expect(screen.getByLabelText('Status')).toHaveValue('hypothesis')
})

it('[R-AUD-02] the evidence panel retries a failed read, clears the last verdict while a new check runs, and reports one that cannot run', async () => {
  const user = userEvent.setup()
  const ready = { audit: null, current: false, configured: true }
  vi.mocked(fake().audit.status).mockRejectedValueOnce(new Error('x')).mockResolvedValue(ready as never)
  render(<EvidencePanel id="cl_1" />)
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByTestId('evidence-panel')).toHaveTextContent('Evidence')
  vi.mocked(fake().audit.run).mockResolvedValueOnce('unchanged')
  await user.click(screen.getByRole('button', { name: /Run|Check/ }))
  expect(await screen.findByText('Already up to date.')).toBeInTheDocument()
  let release!: (v: 'done') => void
  vi.mocked(fake().audit.run).mockImplementationOnce(() => new Promise((r) => (release = r as never)))
  await user.click(screen.getByRole('button', { name: /Run|Check/ }))
  expect(screen.queryByText('Already up to date.')).not.toBeInTheDocument()
  await act(async () => release('done'))
  vi.mocked(fake().audit.run).mockRejectedValueOnce(new Error('x'))
  await user.click(screen.getByRole('button', { name: /Run|Check/ }))
  expect(await screen.findByText('The check failed. Try again.')).toBeInTheDocument()
})

it('[R-DESK-06] text typed back to what the file says is no longer a draft', async () => {
  const user = userEvent.setup()
  render(<ConceptEditor id="c_01" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const box = screen.getByLabelText('Markdown')
  fireEvent.change(box, { target: { value: 'Core text changed' } })
  expect(draftIds()).toEqual(['c_01'])
  fireEvent.change(box, { target: { value: 'Core text.' } })
  expect(draftIds()).toEqual([])
})

it('[R-DESK-06] a concept cannot be made the child of its own descendant', async () => {
  const user = userEvent.setup()
  render(<ConceptEditor id="c_01" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const options = [...(screen.getByLabelText('Parent concept') as HTMLSelectElement).options].map((o) => o.value)
  expect(options).not.toContain('c_01')
  expect(options).not.toContain('c_02')
})

it('[R-DESK-06] Save cannot be sent twice while the first save is on its way', async () => {
  const user = userEvent.setup()
  let finish!: (v: 'ok') => void
  vi.mocked(fake().change).mockImplementationOnce(() => new Promise((r) => (finish = r as never)))
  render(<ConceptEditor id="c_01" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'new text' } })
  const save = screen.getByRole('button', { name: /^Save/ })
  await user.click(save)
  expect(save).toBeDisabled()
  fireEvent.keyDown(screen.getByLabelText('Markdown'), { key: 's', metaKey: true })
  expect(fake().change).toHaveBeenCalledTimes(1)
  await act(async () => finish('ok'))
})

it('[R-DESK-06] when the file disappears under unsaved text the text is kept, can be copied, and cannot be saved over nothing', async () => {
  vi.mocked(fake().note).mockRejectedValue(new Error('gone'))
  useDrafts.setState({ notes: { c_01: { ...note, body: 'precious' } } })
  render(<ConceptEditor id="c_01" />)
  expect(await screen.findByTestId('concept-gone')).toBeInTheDocument()
  expect(screen.getByLabelText('Markdown')).toHaveValue('precious')
  expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Copy my text' })).toBeEnabled()
})

it('[R-DESK-07] a save from the leave prompt that throws is reported and the prompt answers no, so nothing waits for it forever', async () => {
  vi.mocked(fake().claims.update).mockRejectedValue(new Error('x'))
  useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'Knobs', body: 'edited', related_concepts: [], related_raw: [] } } })
  render(<DraftPrompt />)
  let answer: boolean | undefined
  const asked = guard().then((ok) => (answer = ok))
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Go to tab' }))
    await asked
  expect(answer).toBe(false)
  expect(draftIds()).toEqual(['cl_1'])
  expect(useToasts.getState().toasts.length).toBeGreaterThan(0)
})

it('[R-DESK-07] text typed into a draft while the leave prompt saves it is not thrown away, and the person stays', async () => {
  let release!: (v: 'ok') => void
  vi.mocked(fake().claims.update).mockImplementation(() => new Promise((r) => (release = r)))
  useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'Knobs', body: 'edited', related_concepts: [], related_raw: [] } } })
  render(<DraftPrompt />)
  let answer: boolean | undefined
  const asked = guard().then((ok) => (answer = ok))
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  await waitFor(() => expect(fake().claims.update).toHaveBeenCalled())
  act(() => useDrafts.setState((st) => ({ claims: { cl_1: { ...st.claims.cl_1!, body: 'edited again' } } })))
  await act(async () => release('ok'))
  await asked
  expect(answer).toBe(false)
  expect(useDrafts.getState().claims.cl_1?.body).toBe('edited again')
})

it('[R-DESK-07] a workspace switch while the leave prompt saves ends the question instead of holding every later guard', async () => {
  let release!: (v: 'ok') => void
  vi.mocked(fake().claims.update).mockImplementation(() => new Promise((r) => (release = r)))
  useDrafts.setState({ claims: { cl_1: { id: 'cl_1', hash: 'h1', title: 'Knobs', body: 'edited', related_concepts: [], related_raw: [] } } })
  render(<DraftPrompt />)
  const asked = guard()
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  await waitFor(() => expect(fake().claims.update).toHaveBeenCalled())
  act(() => useWorkspace.setState({ view: sampleView({ root: '/other' }) }))
  await act(async () => release('ok'))
  expect(await asked).toBe(false)
  expect(useDrafts.getState().confirm).toBeUndefined()
})

it('[R-DESK-06] the conflict view signs every line, lists the other fields that differ, and asks before dropping my version', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().note).mockResolvedValue({ ...note, hash: 'n2', title: 'Renamed on disk', body: 'one\ntwo\nthree\n' })
  useDrafts.setState({ notes: { c_01: { ...note, body: 'one\nTWO\nthree\n' } } })
  render(<ConceptEditor id="c_01" />)
  await user.click(await screen.findByRole('button', { name: 'Compare' }))
  const diff = screen.getByTestId('conflict-diff').textContent ?? ''
  expect(diff).toContain('− two')
  expect(diff).toContain('+ TWO')
  expect(diff.split('\n').filter((l) => /^[+−] /.test(l)).length).toBe(2)
  expect(screen.getByTestId('conflict-facts')).toHaveTextContent('Renamed on disk')
  await user.click(screen.getByRole('button', { name: 'Load disk version' }))
  expect(draftIds()).toEqual(['c_01'])
  await user.click(within(screen.getByTestId('discard-ask')).getByRole('button', { name: 'Cancel' }))
  expect(draftIds()).toEqual(['c_01'])
  await user.click(screen.getByRole('button', { name: 'Load disk version' }))
  await user.click(within(screen.getByTestId('discard-ask')).getByRole('button', { name: 'Load disk version' }))
  expect(draftIds()).toEqual([])
})

it('[R-DESK-18] a backlink shows its full text on hover, and a section folded by hand stays folded', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ claims: [{ id: 'cl_1', title: 'A very long claim title that gets cut', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_01'] }] }) })
  render(<Backlinks conceptId="c_01" />)
  expect(screen.getByRole('button', { name: 'A very long claim title that gets cut' })).toHaveAttribute('title', 'A very long claim title that gets cut')
  const details = screen.getByTestId('backlinks') as HTMLDetailsElement
  expect(details.open).toBe(true)
  await user.click(within(details).getByText('Related'))
  details.dispatchEvent(new Event('toggle'))
  act(() => useWorkspace.setState({ view: { ...useWorkspace.getState().view! } }))
  expect(details.open).toBe(false)
})

it.each(['concept', 'claim'])('[R-DESK-26] %s retains edits made while saving against the acknowledged version', async kind => {
  const user = userEvent.setup()
  let finish!: (value: 'ok') => void
  const pending = new Promise<'ok'>(resolve => { finish = resolve })
  const isClaim = kind === 'claim'
  vi.mocked(fake().claims.read).mockResolvedValue(claim())
  if (isClaim) vi.mocked(fake().claims.update).mockReturnValueOnce(pending)
  else vi.mocked(fake().change).mockReturnValueOnce(pending)
  render(isClaim ? <ClaimEditor id="cl_1" /> : <ConceptEditor id="c_01" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const type = (value: string) => fireEvent.change(screen.getByLabelText('Markdown'), { target: { value } })
  type('first')
  await user.click(screen.getAllByRole('button', { name: /^Save/ })[0]!)
  type('second')
  const saved = { hash: 'new', body: 'first' }
  vi.mocked(fake().note).mockResolvedValue({ ...note, ...saved })
  vi.mocked(fake().claims.read).mockResolvedValue(claim(saved))
  await act(async () => finish('ok'))
  const drafts = useDrafts.getState()
  expect(isClaim ? drafts.claims.cl_1 : drafts.notes.c_01).toMatchObject({ hash: 'new', body: 'second' })
})

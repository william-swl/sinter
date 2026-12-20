import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { setLanguage } from '../../src/renderer/i18n'
import type { EvidenceAudit } from '../../src/shared/audit'
import { fake } from './fake-sinter'

const audit = (over: Partial<EvidenceAudit> = {}): EvidenceAudit => ({
  version: 1,
  target_id: 'cl_1',
  target_kind: 'claim',
  key: 'k',
  llm_key: 'l',
  audited_at: 't',
  model: 'm',
  statements: [
    { text: 'The CH3 interface forms a knob and a cavity.', verdict: 'supported', reason: '', pairs: [{ anchor: '[^raw/a.md#s1_chunk2]', status: 'valid', supports: true }] },
    { text: 'No homodimer is formed in any condition.', verdict: 'contradicted', reason: 'Source says reduced.', pairs: [{ anchor: '[^raw/gone.pdf#p1_chunk1]', status: 'source_missing', supports: false }] }
  ],
  coverage: 0.5,
  accuracy: 0.5,
  risks: ['contradicted', 'fabricated_anchor'],
  light: 'red',
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
})

it('[R-AUD-02] shows metrics, every risk and each statement’s verdict in words', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit(), current: true, configured: true })
  render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('lamp-evidence')).toHaveTextContent('Evidence: red')
  expect(screen.getByTestId('evidence-panel')).toHaveTextContent('Coverage 50%')
  expect(screen.getByTestId('evidence-panel')).toHaveTextContent('Citation accuracy 50%')
  // The details are folded under the one-line summary until asked for.
  expect(screen.queryByTestId('audit-risks')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Evidence check', expanded: false }))
  const risks = screen.getByTestId('audit-risks')
  expect(risks).toHaveTextContent('A passage contradicts or the claim overstates it')
  expect(risks).toHaveTextContent('A citation points to a source or passage that does not exist')
  const statements = screen.getAllByTestId('audit-statement')
  expect(statements[0]).toHaveTextContent('Supported')
  expect(statements[0]).toHaveTextContent('supports it')
  expect(statements[1]).toHaveTextContent('Contradicted or overstated')
  expect(statements[1]).toHaveTextContent('cannot be used (Source no longer available)')
  expect(screen.queryByTestId('audit-stale')).toBeNull()
})

it('[R-AUD-04] an outdated result is shown as pending and marked outdated, never as the current light', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit({ light: 'green', risks: [] }), current: false, configured: true })
  render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('lamp-evidence')).toHaveTextContent('Evidence: pending')
  expect(screen.getByTestId('audit-stale')).toBeVisible()
})

it('[R-AUD-03] without an auditor the panel says so and cannot run; with one, running reports the outcome', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: false })
  const { unmount } = render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('audit-unconfigured')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Run evidence check' })).toBeDisabled()
  unmount()
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: true })
  vi.mocked(fake().audit.run).mockResolvedValue('failed')
  render(<EvidencePanel id="cl_1" />)
  const button = await screen.findByRole('button', { name: 'Run evidence check' })
  fireEvent.click(button)
  await waitFor(() => expect(fake().audit.run).toHaveBeenCalledWith('cl_1'))
  expect(await screen.findByText('The check failed. Try again.')).toBeVisible()
})

import { RigorPanel } from '../../src/renderer/claims/RigorPanel'
import type { ClaimDoc } from '../../src/shared/claims'

const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1',
  title: 'Knobs',
  status: 'hypothesis',
  related_concepts: [],
  related_raw: [],
  evidence_light: 'green',
  rigor_light: 'challenged',
  impact_alert: false,
  updated_at: 't',
  hash: 'h1',
  body: '## Claim\n\nA.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · hidden_variable · Expression differences.\n- [a] ch_bbbbbbbb · counterexample · A design without knobs. — rebuttal: Different isotype.\n',
  ...over
})

it('[R-AUD-06] lists challenges with their state, offers the three decisions only on open ones and sends them with the read hash', async () => {
  vi.mocked(fake().claims.handleChallenge).mockResolvedValue('ok')
  const reload = vi.fn(async () => undefined)
  render(<RigorPanel doc={claim()} reload={reload} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  // Folded to a summary; the open challenge is listed, the decided one waits behind "Show 1 decided".
  expect(screen.getByTestId('rigor-summary')).toHaveTextContent('1 to decide · 1 decided')
  expect(screen.getAllByTestId('challenge')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Show 1 decided' }))
  const items = screen.getAllByTestId('challenge')
  expect(items[0]).toHaveTextContent('Hidden variable')
  expect(items[0]).toHaveTextContent('Expression differences.')
  expect(items[1]).toHaveTextContent('archived')
  expect(items[1]).toHaveTextContent('Rebuttal: Different isotype.')
  expect(items[1]).not.toHaveTextContent('Turn into question')
  expect(screen.getByRole('button', { name: 'Mark verified' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Turn into question' }))
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1', challenge_id: 'ch_aaaaaaaa', action: 'question' }))
  expect(reload).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Ignore' }))
  await waitFor(() => expect(fake().claims.handleChallenge).toHaveBeenLastCalledWith({ id: 'cl_1', hash: 'h1', challenge_id: 'ch_aaaaaaaa', action: 'ignore' }))
})

it('[R-AUD-06] marking verified is possible only when nothing is open, and only by pressing the button', async () => {
  vi.mocked(fake().claims.markVerified).mockResolvedValue('ok')
  render(<RigorPanel doc={claim({ body: '## Pending challenges\n\n- [i] ch_aaaaaaaa · alternative · Rival.\n' })} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  const button = screen.getByRole('button', { name: 'Mark verified' })
  expect(button).toBeEnabled()
  fireEvent.click(button)
  await waitFor(() => expect(fake().claims.markVerified).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1' }))
})

it('[R-AUD-06] a blocked run explains why in words, and an evidence warning needs an explicit go-ahead', async () => {
  vi.mocked(fake().claims.runRigor).mockResolvedValueOnce({ outcome: 'blocked', block: 'same_family' })
  render(<RigorPanel doc={claim({ body: '', rigor_light: 'untested' })} reload={async () => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  fireEvent.click(screen.getByRole('button', { name: 'Run rigor check' }))
  expect(await screen.findByTestId('rigor-blocked')).toHaveTextContent('same model family as the compiler')
  expect(fake().claims.runRigor).toHaveBeenCalledWith('cl_1', false)
  vi.mocked(fake().claims.runRigor).mockResolvedValueOnce({ outcome: 'evidence_warning' })
  fireEvent.click(screen.getByRole('button', { name: 'Run rigor check' }))
  expect(await screen.findByTestId('rigor-warning')).toBeVisible()
  expect(screen.queryByTestId('rigor-blocked')).toBeNull()
  vi.mocked(fake().claims.runRigor).mockResolvedValueOnce({ outcome: 'done', added: 3 })
  fireEvent.click(screen.getByRole('button', { name: 'Run anyway' }))
  await waitFor(() => expect(fake().claims.runRigor).toHaveBeenLastCalledWith('cl_1', true))
})

import { ImpactPanel } from '../../src/renderer/claims/ImpactPanel'

it('[R-AUD-07] an alert shows the confirmed condition and the triggering passage, and acknowledging asks for nothing else', async () => {
  vi.mocked(fake().claims.impacts).mockResolvedValue([
    { condition_id: 'a', condition: 'Homodimer ≥ 30% under matched expression.', anchor: '[^raw/new.pdf#p6_chunk2]', excerpt: 'Homodimer reached 34%.', detected_at: 't', acknowledged: false },
    { condition_id: 'b', condition: 'Old one.', anchor: '[[x]]', excerpt: 'old', detected_at: 't', acknowledged: true }
  ])
  vi.mocked(fake().claims.acknowledgeImpact).mockResolvedValue('ok')
  const reload = vi.fn(async () => undefined)
  render(<ImpactPanel doc={claim({ impact_alert: true })} reload={reload} />)
  const records = await screen.findAllByTestId('impact-record')
  expect(records).toHaveLength(1)
  expect(records[0]).toHaveTextContent('Homodimer ≥ 30% under matched expression.')
  expect(records[0]).toHaveTextContent('Homodimer reached 34%.')
  expect(screen.getByTestId('impact-panel')).toHaveTextContent('the status, the lights and concept mastery stay as they are')
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
  // It asks once before the red mark goes; Cancel leaves everything as it was.
  expect(screen.getByTestId('impact-ask')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(fake().claims.acknowledgeImpact).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
  fireEvent.click(screen.getByRole('button', { name: 'Mark as seen' }))
  await waitFor(() => expect(fake().claims.acknowledgeImpact).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1' }))
  expect(reload).toHaveBeenCalled()
})

it('[R-AUD-07] without an alert the panel is not shown', async () => {
  vi.mocked(fake().claims.impacts).mockResolvedValue([])
  render(<ImpactPanel doc={claim({ impact_alert: false })} reload={async () => undefined} />)
  await waitFor(() => expect(fake().claims.impacts).toHaveBeenCalled())
  expect(screen.queryByTestId('impact-panel')).toBeNull()
})

import { BriefDialog } from '../../src/renderer/overlays/BriefDialog'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { sampleView } from './fake-sinter'

it('[R-BRIEF-02] previews the chosen items, exports the previewed text by hash and reports a changed project', async () => {
  useWorkspace.setState({
    view: sampleView({ claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] })
  })
  vi.mocked(fake().brief.preview).mockImplementation(async (r) => ({ title: 't', markdown: `# brief for ${r.claims.join(',') || 'nothing'}\n`, hash: `h-${r.claims.length}`, flagged: r.claims.length }))
  vi.mocked(fake().brief.export).mockResolvedValueOnce({ status: 'changed' }).mockResolvedValueOnce({ status: 'saved', path: '/tmp/b.md' })
  render(<BriefDialog />)
  // Nothing chosen: no preview is asked for.
  expect(fake().brief.preview).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Knobs drive pairing'))
  await waitFor(() => expect(screen.getByTestId('brief-preview')).toHaveTextContent('brief for cl_1'))
  expect(screen.getByText('1 place(s) marked unverified or needing a check')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }))
  await waitFor(() => expect(fake().brief.export).toHaveBeenCalledWith({ concepts: [], claims: ['cl_1'], zh: false }, 'h-1'))
  expect(await screen.findByText(/The project changed since the preview/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }))
  expect(await screen.findByText('Saved to /tmp/b.md')).toBeVisible()
})

it('[R-BRIEF-02] with nothing chosen export and copy are off, and a background refresh of the workspace does not wipe the “Saved to” note', async () => {
  useWorkspace.setState({
    view: sampleView({ claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] })
  })
  vi.mocked(fake().brief.preview).mockImplementation(async (r) => ({ title: 't', markdown: `# brief for ${r.claims.join(',') || 'nothing'}\n`, hash: `h-${r.claims.length}`, flagged: 0 }))
  vi.mocked(fake().brief.export).mockResolvedValue({ status: 'saved', path: '/tmp/b.md' })
  render(<BriefDialog />)
  expect(screen.getByRole('button', { name: 'Export Markdown' })).toBeDisabled()
  expect(fake().brief.preview).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: /^Copy/ })).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Knobs drive pairing'))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export Markdown' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }))
  expect(await screen.findByText('Saved to /tmp/b.md')).toBeVisible()
  // A refresh that changes nothing chosen (a new view object, same content) asks for no new preview; one that changes the chosen claim does, and the note stays.
  const same = { ...useWorkspace.getState().view! }
  await act(async () => useWorkspace.setState({ view: same }))
  expect(fake().brief.preview).toHaveBeenCalledTimes(1)
  const refreshed = { ...same, claims: same.claims.map((c) => ({ ...c, evidence_light: 'green' as const })) }
  await act(async () => useWorkspace.setState({ view: refreshed }))
  await waitFor(() => expect(fake().brief.preview).toHaveBeenCalledTimes(2))
  expect(screen.getByText('Saved to /tmp/b.md')).toBeVisible()
})

it('[R-AUD-07] acknowledging cannot be sent twice while it is on its way', async () => {
  vi.mocked(fake().claims.impacts).mockResolvedValue([
    { condition_id: 'a', condition: 'Homodimer ≥ 30%.', anchor: '[^raw/new.pdf#p6_chunk2]', excerpt: 'Homodimer reached 34%.', detected_at: 't', acknowledged: false }
  ])
  let finish!: (v: 'ok') => void
  vi.mocked(fake().claims.acknowledgeImpact).mockReset()
  vi.mocked(fake().claims.acknowledgeImpact).mockImplementation(() => new Promise((r) => (finish = r as (v: 'ok') => void)))
  render(<ImpactPanel doc={claim({ impact_alert: true })} reload={async () => undefined} />)
  await screen.findAllByTestId('impact-record')
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
  fireEvent.click(screen.getByRole('button', { name: 'Mark as seen' }))
  expect(screen.getByRole('button', { name: 'Mark as seen' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Mark as seen' }))
  expect(fake().claims.acknowledgeImpact).toHaveBeenCalledTimes(1)
  finish('ok')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeEnabled())
})

it('[R-BRIEF-03] the brief is two columns — a searchable choice and the preview — and the preview reads rendered or as the Markdown that is saved', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] }) })
  vi.mocked(fake().brief.preview).mockImplementation(async () => ({ title: 'T', markdown: '# Heading\n\n- item **bold**', hash: 'h', flagged: 0 }))
  render(<BriefDialog />)
  await user.click(screen.getByLabelText('Knobs drive pairing'))
  const preview = await screen.findByTestId('brief-preview')
  await waitFor(() => expect(within(preview).getByRole('heading', { name: 'Heading' })).toBeInTheDocument())
  expect(within(preview).getByText('bold').tagName).toBe('STRONG')
  await user.click(screen.getByRole('button', { name: 'Markdown' }))
  expect(screen.getByTestId('brief-preview').querySelector('pre')).toHaveTextContent('# Heading')
  // The search narrows the lists, and "Select all" then takes only what is shown.
  const claims = within(screen.getByTestId('brief-claims'))
  const before = claims.queryAllByRole('checkbox').length
  await user.type(screen.getByRole('textbox', { name: 'Search concepts and claims' }), 'zzzz-nothing')
  expect(claims.queryAllByRole('checkbox')).toHaveLength(0)
  expect(before).toBeGreaterThan(0)
})

it('[R-BRIEF-04] "Select all" and "Clear" touch only the items the search shows; hidden ones keep their choice', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({
    view: sampleView({
      claims: [
        { id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'a', file: 'claims/a.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] },
        { id: 'cl_2', title: 'Cavity size', status: 'hypothesis', slug: 'b', file: 'claims/b.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }
      ]
    })
  })
  vi.mocked(fake().brief.preview).mockImplementation(async (r) => ({ title: 't', markdown: `# ${r.claims.join(',')}`, hash: 'h', flagged: 0 }))
  render(<BriefDialog />)
  const claims = within(await screen.findByTestId('brief-claims'))
  await user.click(claims.getByRole('checkbox', { name: 'Cavity size' }))
  await user.type(screen.getByRole('textbox', { name: 'Search concepts and claims' }), 'knobs')
  expect(claims.queryByRole('checkbox', { name: 'Cavity size' })).not.toBeInTheDocument()
  await user.click(screen.getAllByRole('button', { name: 'Select filtered' })[0]!)
  await user.click(screen.getByRole('textbox', { name: 'Search concepts and claims' })); await user.keyboard('{Escape}')
  expect(claims.getByRole('checkbox', { name: 'Cavity size' })).toBeChecked()
  expect(claims.getByRole('checkbox', { name: 'Knobs drive pairing' })).toBeChecked()
  await user.type(screen.getByRole('textbox', { name: 'Search concepts and claims' }), 'knobs')
  await user.click(screen.getAllByRole('button', { name: 'Clear filtered' })[0]!)
  await user.click(screen.getByRole('textbox', { name: 'Search concepts and claims' })); await user.keyboard('{Escape}')
  expect(claims.getByRole('checkbox', { name: 'Cavity size' })).toBeChecked()
  expect(claims.getByRole('checkbox', { name: 'Knobs drive pairing' })).not.toBeChecked()
})

it('[R-AUD-02] a failed check leaves the previous evidence collapsed', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit(), current: true, configured: true })
  vi.mocked(fake().audit.run).mockResolvedValue('failed')
  render(<EvidencePanel id="cl_1" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Run evidence check' }))
  await screen.findByText('The check failed. Try again.')
  expect(screen.getByRole('button', { name: 'Evidence check', expanded: false })).toBeVisible()
})

it('[R-AUD-07] when refreshing the alert fails the records already shown stay, with the error, and acknowledging is held back', async () => {
  const rec = { condition_id: 'a', condition: 'Homodimer ≥ 30%.', anchor: '[^raw/new.pdf#p6_chunk2]', excerpt: 'Homodimer reached 34%.', detected_at: 't', acknowledged: false }
  vi.mocked(fake().claims.impacts).mockReset()
  vi.mocked(fake().claims.impacts).mockResolvedValueOnce([rec]).mockRejectedValue(new Error('x'))
  const { rerender } = render(<ImpactPanel doc={claim({ impact_alert: true })} reload={async () => undefined} />)
  await screen.findAllByTestId('impact-record')
  rerender(<ImpactPanel doc={claim({ impact_alert: true, hash: 'h2' })} reload={async () => undefined} />)
  expect(await screen.findByTestId('impact-load-failed')).toBeInTheDocument()
  expect(screen.getAllByTestId('impact-record')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDisabled()
})

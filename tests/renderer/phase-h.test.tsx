import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClaimDraftDialog } from '../../src/renderer/claims/ClaimDraftDialog'
import { useClaimDraft } from '../../src/renderer/claims/draft'
import { ImpactPanel } from '../../src/renderer/claims/ImpactPanel'
import { RigorPanel } from '../../src/renderer/claims/RigorPanel'
import { setLanguage } from '../../src/renderer/i18n'
import { HistoryModal } from '../../src/renderer/overlays/HistoryModal'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { ClaimDoc, ClaimDraft } from '../../src/shared/claims'
import type { SettingsView } from '../../src/shared/settings'
import { fake, openFlow, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
})

const claim = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  id: 'cl_1', title: 'Knobs', status: 'hypothesis', related_concepts: [], related_raw: [], evidence_light: 'green', rigor_light: 'challenged', impact_alert: true, updated_at: 't', hash: 'h1',
  body: '## Claim\n\nA.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · hidden_variable · Expression differences.\n- [a] ch_bbbbbbbb · counterexample · No knobs. — rebuttal: Old.\n',
  ...over
})
const draft = (over: Partial<ClaimDraft> = {}): ClaimDraft => ({ title: 'T', claim: 'C', scope: '', failure_conditions: [], evidence: [], unresolved: [], ...over }) as ClaimDraft

it('[R-CLM-05] a failure condition that is already in the list cannot be added again, and a typed one says it will be included on create', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.draft).mockResolvedValue(draft())
  useClaimDraft.getState().open({ origin: 'reply', text: 'x' })
  render(<ClaimDraftDialog />)
  const cond = await screen.findByLabelText('Add a failure condition…')
  await user.type(cond, 'Never holds')
  expect(screen.getByTestId('condition-note')).toHaveTextContent('will be included when you create')
  await user.keyboard('{Enter}')
  await user.type(cond, 'Never holds')
  expect(screen.getByTestId('condition-note')).toHaveTextContent('Already in the list')
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  await user.keyboard('{Enter}')
  expect(screen.getAllByTestId('custom-condition')).toHaveLength(1)
})

it('[R-AUD-06] a check that finds nothing new says so; the reopen question has Cancel in focus and Esc backs out of it', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.runRigor).mockResolvedValue({ outcome: 'done', added: 0 })
  render(<RigorPanel doc={claim({ rigor_light: 'verified' })} reload={async () => undefined} />)
  await user.click(screen.getByRole('button', { name: 'Rigor check', expanded: false }))
  await user.click(screen.getByRole('button', { name: /Run|Check/ }))
  await waitFor(() => expect(useToasts.getState().toasts.some((x) => /nothing new/.test(x.title))).toBe(true))
  await user.click(screen.getByRole('button', { name: 'Show 1 decided' }))
  await user.click(screen.getByRole('button', { name: 'Reopen' }))
  const ask = screen.getByTestId('reopen-confirm')
  expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  fireEvent.keyDown(within(ask).getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
  expect(screen.queryByTestId('reopen-confirm')).toBeNull()
})

it('[R-AUD-07] when the evidence behind an alert cannot be read, it says so, cannot be acknowledged unseen, and can be read again', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.impacts).mockRejectedValueOnce(new Error('x')).mockResolvedValue([
    { condition_id: 'a', condition: 'Cond.', anchor: '[[x]]', excerpt: 'seen', detected_at: 't', acknowledged: false }
  ])
  render(<ImpactPanel doc={claim()} reload={async () => undefined} />)
  const failed = await screen.findByTestId('impact-load-failed')
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDisabled()
  await user.click(within(failed).getByRole('button', { name: 'Retry' }))
  await screen.findAllByTestId('impact-record')
  expect(screen.queryByTestId('impact-load-failed')).toBeNull()
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeEnabled()
})

it('[R-SNAP-06] choosing again the snapshot that failed to preview tries it again', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().history.list).mockResolvedValue([{ snapshot_id: 'snap_1', ts: new Date(Date.now() - 12 * 60000).toISOString(), actor: 'user' as const, reason: 'edit', affected_files: ['concepts/a.md'], absent: [] }] as never)
  vi.mocked(fake().preview).mockRejectedValueOnce(new Error('x')).mockResolvedValue([{ file: 'concepts/a.md', before: 'a', after: 'b' }])
  render(<HistoryModal close={() => {}} />)
  const entry = await screen.findByRole('button', { name: /min ago/ })
  await user.click(entry)
  await screen.findByTestId('history-preview-error')
  await user.click(entry)
  await screen.findByTestId('history-file')
  expect(fake().preview).toHaveBeenCalledTimes(2)
})

const view = (): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', key: 'not_needed', scope: 'global' },
    { id: 'direct_api', type: 'api_key', protocol: 'anthropic', key: 'saved', keyTail: 'c4Zq', scope: 'global' }
  ],
  routing: { chat_primary: { provider: 'claude_cli', model: 'claude-opus-4-6' } },
  tasks: ['chat_primary'],
  overrides: null,
  errors: []
} as SettingsView)

it('[R-PROV-19] closing while a task still has a provider but no model keeps the dialog open on that row', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await openFlow(user)
  await user.click(await screen.findByRole('button', { name: 'Chat answers' }))
  await user.selectOptions(screen.getByLabelText(/Provider/), 'direct_api')
  await user.click(screen.getByRole('combobox', { name: /Model/ }))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(await screen.findByTestId('model-required')).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  expect(fake().settings.setRoute).not.toHaveBeenCalled()
})

it('[R-PROV-17] a task named from outside while a provider form is open asks before leaving the form', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
  await user.type(screen.getByLabelText(/^Name/), 'my_api')
  act(() => useSettingsDialog.getState().show('chat_primary'))
  expect(await screen.findByRole('button', { name: 'Keep editing' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'AI pipeline' })).toHaveAttribute('aria-selected', 'true')
})

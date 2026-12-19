import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { BriefDialog } from '../../src/renderer/overlays/BriefDialog'
import { HistoryModal } from '../../src/renderer/overlays/HistoryModal'
import { setLanguage } from '../../src/renderer/i18n'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SettingsView } from '../../src/shared/settings'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView() })
})

it('[R-BRIEF-04] with a search on, the bulk buttons say they act on the results, and chosen items the search hides are counted', async () => {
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
  expect(screen.getAllByRole('button', { name: 'Select all' }).length).toBeGreaterThan(0)
  await user.click(claims.getByRole('checkbox', { name: 'Cavity size' }))
  await user.type(screen.getByRole('textbox', { name: 'Search concepts and claims' }), 'knobs')
  expect(screen.getAllByRole('button', { name: 'Select filtered' }).length).toBeGreaterThan(0)
  expect(screen.getAllByRole('button', { name: 'Clear filtered' }).length).toBeGreaterThan(0)
  expect(screen.getByTestId('brief-claims-hidden')).toHaveTextContent('1 selected not in the current search')
})

it('[R-SNAP-06] a preview that cannot be read and a restore that did not go through are told apart, each where it happened', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().history.list).mockResolvedValue([{ snapshot_id: 'snap_1', ts: new Date(Date.now() - 12 * 60000).toISOString(), actor: 'user' as const, reason: 'edit', affected_files: ['concepts/a.md'], absent: [] }] as never)
  vi.mocked(fake().preview).mockRejectedValueOnce(new Error('x')).mockResolvedValue([{ file: 'concepts/a.md', before: 'a', after: 'b' }])
  vi.mocked(fake().history.restore).mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined as never)
  const close = vi.fn()
  render(<HistoryModal close={close} />)
  await user.click(await screen.findByRole('button', { name: /min ago/ }))
  expect(await screen.findByTestId('history-preview-error')).toBeInTheDocument()
  expect(screen.queryByTestId('history-restore-error')).toBeNull()
  await user.click(within(screen.getByTestId('history-preview-error')).getByRole('button', { name: 'Retry' }))
  await screen.findByTestId('history-file')
  await user.click(screen.getByRole('button', { name: /Restore this version|Restore|Roll back/i }))
  await user.click(within(screen.getByTestId('history-confirm')).getByRole('button', { name: 'Confirm restore' }))
  expect(await screen.findByTestId('history-restore-error')).toBeInTheDocument()
  expect(screen.queryByTestId('history-preview-error')).toBeNull()
  await user.click(within(screen.getByTestId('history-confirm')).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
})

const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', key: 'not_needed', scope: 'global' },
    { id: 'direct_api', type: 'api_key', protocol: 'anthropic', key: 'saved', keyTail: 'c4Zq', scope: 'global' },
    { id: 'gw', type: 'gateway', protocol: 'openai_compatible', base_url: 'http://x/v1', key: 'not_needed', scope: 'global' }
  ],
  routing: { chat_primary: { provider: 'claude_cli', model: 'claude-opus-4-6' } },
  tasks: ['chat_primary'],
  overrides: null,
  errors: [],
  ...over
} as SettingsView)

it('[R-PROV-17] the keys note belongs to the providers tab only, and leaving it with an edited provider form asks first', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  const dialog = await screen.findByRole('dialog', { name: 'Settings' })
  expect(dialog.textContent).toMatch(/AI providers · Keys are stored/)
  await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
  await user.type(screen.getByLabelText(/^Name/), 'my_api')
  await user.click(screen.getByRole('tab', { name: 'Task models' }))
  expect(screen.getByRole('button', { name: 'Keep editing' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'AI providers' })).toHaveAttribute('aria-selected', 'true')
  await user.click(screen.getByRole('button', { name: 'Keep editing' }))
  await user.click(screen.getByRole('tab', { name: 'Task models' }))
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  expect(screen.getByRole('tab', { name: 'Task models' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.queryByTestId('provider-form')).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Settings' }).textContent).not.toMatch(/Keys are stored/)
})

it('[R-PROV-17] a CLI command or a gateway address left empty is flagged right under its box', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
  await user.selectOptions(screen.getByLabelText('Type'), 'cli')
  const command = screen.getByLabelText(/^Command/)
  await user.click(command)
  await user.tab()
  expect(within(command.closest('label')!).getByRole('alert')).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Type'), 'gateway')
  const url = screen.getByLabelText(/^Address|URL/i)
  await user.click(url)
  await user.tab()
  expect(within(url.closest('label')!).getByRole('alert')).toBeInTheDocument()
})

it('[R-PROV-19] choosing a provider of another kind and leaving the model empty says the change is not saved', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('tab', { name: 'Task models' }))
  await user.selectOptions(screen.getByLabelText(/Provider/), 'direct_api')
  const model = screen.getByRole('combobox', { name: /Model/ })
  await user.click(model)
  fireEvent.blur(model)
  expect(await screen.findByTestId('model-required')).toBeInTheDocument()
  expect(fake().settings.setRoute).not.toHaveBeenCalled()
})

it('[R-SNAP-06] a snapshot of files that cannot be put back is shown as a record: no preview request, no restore, and it says why', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().history.list).mockResolvedValue([{ snapshot_id: 'snap_2', ts: new Date(Date.now() - 12 * 60000).toISOString(), actor: 'system' as const, reason: 'import a.md', affected_files: ['sessions/s1.md'], absent: [] }] as never)
  vi.mocked(fake().preview).mockClear()
  render(<HistoryModal close={vi.fn()} />)
  await user.click(await screen.findByRole('button', { name: /min ago/ }))
  expect(await screen.findByTestId('history-readonly')).toHaveTextContent('sessions/s1.md')
  expect(fake().preview).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /Restore/ })).toBeNull()
  expect(screen.queryByTestId('history-preview-error')).toBeNull()
})

it('[R-BRIEF-02] a saved export is told in the success colour and a failed one in the error colour', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ claims: [{ id: 'cl_1', title: 'Knobs', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }] }) })
  vi.mocked(fake().brief.preview).mockResolvedValue({ title: 't', markdown: '# x', hash: 'h', flagged: 0 })
  vi.mocked(fake().brief.export).mockResolvedValueOnce({ status: 'saved', path: '/tmp/b.md' }).mockRejectedValueOnce(new Error('x'))
  render(<BriefDialog />)
  await user.click(screen.getByLabelText('Knobs'))
  const exportButton = await screen.findByRole('button', { name: 'Export Markdown' })
  await waitFor(() => expect(exportButton).toBeEnabled())
  await user.click(exportButton)
  expect(await screen.findByText('Saved to /tmp/b.md')).toHaveClass('text-mastered')
  await user.click(screen.getByRole('button', { name: 'Export Markdown' }))
  await waitFor(() => expect(screen.getByRole('status', { name: '' })).toHaveClass('text-danger'))
})

it('[R-PROV-19] removing a provider while a route still has no model stops, and shows that row instead of saving around it', async () => {
  const user = userEvent.setup()
  useSettingsDialog.setState({ open: true })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('tab', { name: 'Task models' }))
  await user.selectOptions(screen.getByLabelText(/Provider/), 'direct_api')
  await user.click(screen.getByRole('tab', { name: 'AI providers' }))
  const cards = await screen.findAllByTestId('provider-card')
  await user.click(within(cards[0]!).getByRole('button', { name: 'Remove' }))
  await user.click(within(cards[0]!).getByRole('button', { name: 'Remove' }))
  expect(fake().settings.removeProvider).not.toHaveBeenCalled()
  expect(await screen.findByTestId('model-required')).toBeInTheDocument()
})

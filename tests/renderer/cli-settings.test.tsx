import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import type { DetectedCli, SettingsView } from '../../src/shared/settings'
import { fake, openFlow } from './fake-sinter'

const TASKS = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision', 'evidence_auditor', 'adversarial_auditor'] as const
const r = (provider: string, model: string) => ({ provider, model })
const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', dialect: 'claude', models: ['opus', 'sonnet'], key: 'not_needed', scope: 'global' },
    { id: 'api', type: 'api_key', protocol: 'openai_compatible', key: 'saved', keyTail: 'abcd', scope: 'global', models: ['x-1'] }
  ],
  routing: { chat_primary: r('claude_cli', 'opus'), raw_router: r('claude_cli', 'sonnet') },
  overrides: null,
  tasks: [...TASKS],
  errors: [],
  ...over
})
const cli = (over: Partial<DetectedCli>): DetectedCli => ({ dialect: 'claude', id: 'claude_cli', command: 'claude', installed: true, version: '2.1.4', authStatus: 'ready', defaultModel: 'opus', models: [{ id: 'opus', isDefault: true }, { id: 'sonnet' }, { id: 'haiku' }, { id: 'm4' }, { id: 'm5' }, { id: 'm6' }], cacheMissing: false, ...over })
const codex = (over: Partial<DetectedCli> = {}): DetectedCli => cli({ dialect: 'codex', id: 'codex_cli', command: 'codex', version: '0.43.0', authStatus: 'unauthenticated', defaultModel: null, models: [], cacheMissing: true, ...over })

beforeEach(async () => {
  await setLanguage('en')
  useSettingsDialog.setState({ open: true, task: null })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  vi.mocked(fake().settings.detectClis).mockResolvedValue([cli({}), codex()])
})

describe('local tools', () => {
  it('[R-PROV-27] each tool found is a card with its state, version, models (four, then +N) and the hint when its model list is missing', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    const cards = await screen.findAllByTestId('cli-card')
    expect(fake().settings.detectClis).toHaveBeenCalledWith(true)
    const [claude, cx] = cards as [HTMLElement, HTMLElement]
    expect(claude).toHaveTextContent('Claude Code CLI')
    expect(within(claude).getByTestId('cli-state')).toHaveTextContent('Ready')
    expect(claude).toHaveTextContent('2.1.4')
    expect(within(claude).getByTestId('cli-models').children).toHaveLength(5)
    expect(claude).toHaveTextContent('opus · CLI default')
    await user.click(within(claude).getByRole('button', { name: '+2' }))
    expect(within(claude).getByTestId('cli-models').children).toHaveLength(7)
    expect(within(cx).getByTestId('cli-state')).toHaveTextContent('Not signed in')
    expect(within(cx).getByTestId('cli-cache-missing')).toHaveTextContent('run codex once')
    // No duplicate card for a provider that has one of these.
    expect(screen.getAllByTestId('provider-card')).toHaveLength(1)
  })

  it('[R-PROV-27] a tool that is installed but not set up can be enabled in one click; one that is not installed cannot', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.detectClis).mockResolvedValue([cli({ installed: false, version: null, models: [] }), codex({ authStatus: 'ready', cacheMissing: false })])
    render(<SettingsDialog />)
    const [claude, cx] = (await screen.findAllByTestId('cli-card')) as [HTMLElement, HTMLElement]
    expect(within(claude).getByTestId('cli-state')).toHaveTextContent('Not installed')
    expect(within(claude).queryByRole('button', { name: 'Enable' })).not.toBeInTheDocument()
    await user.click(within(cx).getByRole('button', { name: 'Enable' }))
    expect(fake().settings.saveProvider).toHaveBeenCalledWith({ type: 'cli', id: 'codex_cli', scope: 'global', command: 'codex' })
  })

  it('[R-PROV-27] Re-detect looks again at the shell and the tools; a refresh on one card does not hold the other', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ providers: [...view().providers, { id: 'codex_cli', type: 'cli', command: 'codex', dialect: 'codex', key: 'not_needed', scope: 'global' }] }))
    let finish!: () => void
    vi.mocked(fake().settings.refreshModels).mockImplementationOnce(() => new Promise((res) => (finish = () => res({ ok: true, models: [], fetchedAt: '' }))))
    render(<SettingsDialog />)
    const [claude, cx] = (await screen.findAllByTestId('cli-card')) as [HTMLElement, HTMLElement]
    await user.click(within(claude).getByRole('button', { name: 'Refresh the model list · claude_cli' }))
    expect(within(claude).getByRole('button', { name: 'Refresh the model list · claude_cli' })).toBeDisabled()
    expect(within(cx).getByRole('button', { name: 'Refresh the model list · codex_cli' })).toBeEnabled()
    finish()
    await waitFor(() => expect(within(claude).getByRole('button', { name: 'Refresh the model list · claude_cli' })).toBeEnabled())
    vi.mocked(fake().settings.detectClis).mockClear()
    vi.mocked(fake().providers.recheck).mockClear()
    await user.click(screen.getByRole('button', { name: 'Re-detect' }))
    expect(fake().providers.recheck).toHaveBeenCalled()
    expect(fake().settings.detectClis).toHaveBeenCalledWith(true)
  })

  it('[R-PROV-27] a failed provider with no stated reason shows its detail instead of nothing', async () => {
    const { useWorkspace } = await import('../../src/renderer/store/workspace')
    const { act } = await import('@testing-library/react')
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    act(() => useWorkspace.setState({ providers: { providers: [{ id: 'api', ok: false, detail: 'connection refused' }], circuit: { open: false }, configErrors: [], models: {} } as never }))
    expect(await screen.findByText('connection refused')).toBeInTheDocument()
  })
})

describe('main model', () => {
  it('[R-PROV-28] the picker is grouped by provider, marks the tool’s default, and one pick writes provider and model together', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ routing: { chat_primary: r('claude_cli', 'opus'), raw_router: r('claude_cli', 'sonnet') } }))
    render(<SettingsDialog />)
    await screen.findAllByTestId('cli-card')
    await user.click(screen.getByRole('button', { name: 'Main model' }))
    const list = screen.getByRole('listbox', { name: 'Main model' })
    expect(within(list).getByText('Claude CLI')).toBeInTheDocument()
    expect(within(list).getByText('api')).toBeInTheDocument()
    expect(within(list).getByRole('option', { name: /^opus/ })).toHaveTextContent('CLI default')
    vi.mocked(fake().settings.setRoute).mockClear()
    // Not "single": only the main model moves.
    await user.click(within(list).getByRole('option', { name: 'x-1' }))
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledTimes(1))
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: r('api', 'x-1') })
  })

  it('[R-PROV-28] in single-model mode the pick moves every task; keys search, move and choose', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ routing: { chat_primary: r('claude_cli', 'opus'), raw_router: r('claude_cli', 'opus') } }))
    render(<SettingsDialog />)
    await screen.findAllByTestId('cli-card')
    expect(screen.getByRole('button', { name: /^One model for the whole flow/ })).toHaveAttribute('aria-pressed', 'true')
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.click(screen.getByRole('button', { name: 'Main model' }))
    await user.keyboard('x-1')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(vi.mocked(fake().settings.setRoute).mock.calls.length).toBeGreaterThanOrEqual(6))
    const tasks = vi.mocked(fake().settings.setRoute).mock.calls.map(([c]) => c.task)
    expect(tasks).toEqual(expect.arrayContaining(['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision']))
    expect(vi.mocked(fake().settings.setRoute).mock.calls.every(([c]) => JSON.stringify(c.route) === JSON.stringify(r('api', 'x-1')))).toBe(true)
  })

  it('[R-PROV-28] the project view stays after a change, and the flow stays open', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ overrides: { raw_router: r('api', 'x-1') } }))
    render(<SettingsDialog />)
    await openFlow(user)
    await user.click(screen.getByRole('button', { name: 'This project only' }))
    await user.click(screen.getByRole('button', { name: /^Tiered by role/ }))
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: 'This project only' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: /Advanced: staged flow/ })).toHaveAttribute('aria-expanded', 'true')
    expect(vi.mocked(fake().settings.setRoute).mock.calls.every(([c]) => c.scope === 'project')).toBe(true)
  })
})

describe('staged flow', () => {
  it('[R-PROV-28] the flow starts folded and says which mode it is in', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    const toggle = await screen.findByRole('button', { name: /Advanced: staged flow/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('flow-graph')).not.toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByTestId('flow-graph')).toBeInTheDocument()
  })

  it('[R-PROV-28] a node can follow the main model, or be left with Cancel without saving what was typed', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await openFlow(user)
    await user.click(screen.getByRole('button', { name: 'Source routing' }))
    await user.click(within(screen.getByTestId('node-config')).getByRole('button', { name: 'Follow main model' }))
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'raw_router', scope: 'global', route: r('claude_cli', 'opus') }))
    await waitFor(() => expect(screen.queryByTestId('node-config')).not.toBeInTheDocument())
    // The main task itself has nothing to follow.
    await user.click(screen.getByRole('button', { name: 'Chat answers' }))
    expect(within(screen.getByTestId('node-config')).queryByRole('button', { name: 'Follow main model' })).not.toBeInTheDocument()
    vi.mocked(fake().settings.setRoute).mockClear()
    const box = within(screen.getByTestId('node-config')).getByRole('combobox', { name: /· Model$/ })
    await user.clear(box)
    await user.type(box, 'half-typed')
    await user.click(within(screen.getByTestId('node-config')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('node-config')).not.toBeInTheDocument()
    expect(fake().settings.setRoute).not.toHaveBeenCalled()
  })

  it('[R-PROV-24] a hit rate above 100% is shown as 100% on the node', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().cacheStats).mockResolvedValue({ sessions: [{ id: 's', title: 'S', turns: 1, input: 100, cacheRead: 150, last: 1, unrecorded: 0 }], background: [], summary: { input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 } })
    render(<SettingsDialog />)
    await openFlow(user)
    expect(await screen.findByTestId('cache-chat_primary')).toHaveTextContent('100% ·')
  })

  it('[R-PROV-17] a save that fails for another reason keeps the dialog open and says so', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await openFlow(user)
    await user.click(screen.getByRole('button', { name: 'Source routing' }))
    const box = within(screen.getByTestId('node-config')).getByRole('combobox', { name: /· Model$/ })
    await user.clear(box)
    await user.type(box, 'new-model')
    vi.mocked(fake().settings.setRoute).mockRejectedValue(new Error('disk full'))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(await screen.findByText(/disk full/)).toBeInTheDocument()
    expect(useSettingsDialog.getState().open).toBe(true)
  })
})

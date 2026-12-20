import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { cachePool, sameFamily } from '../../src/renderer/settings/ModelFlowGraph'
import { useToasts } from '../../src/renderer/store/toasts'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import type { SettingsView } from '../../src/shared/settings'
import { fake } from './fake-sinter'

const TASKS = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision', 'evidence_auditor', 'adversarial_auditor'] as const
const r = (provider: string, model: string, family?: string) => ({ provider, model, ...(family ? { family } : {}) })
const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', dialect: 'claude', models: ['m-big'], key: 'not_needed', scope: 'global' },
    { id: 'api', type: 'api_key', protocol: 'openai_compatible', key: 'saved', keyTail: 'abcd', scope: 'global', models: ['x-1', 'x-2'], modelsFetchedAt: '2026-12-01T00:00:00.000Z' }
  ],
  routing: {
    chat_primary: r('api', 'x-1'),
    raw_router: r('claude_cli', 'm-small'),
    queue_resolver: r('claude_cli', 'm-small'),
    session_summarizer: r('api', 'x-2'),
    wiki_compiler: r('api', 'x-1', 'gpt'),
    adversarial_auditor: r('api', 'x-2', 'gpt')
  },
  overrides: { raw_router: r('api', 'x-2') },
  tasks: [...TASKS],
  errors: [],
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useSettingsDialog.setState({ open: true, task: null })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  vi.mocked(fake().cacheStats).mockResolvedValue({ sessions: [{ id: 's', title: 'S', turns: 3, input: 1000, cacheRead: 800, last: 0.8, unrecorded: 0 }], background: [{ task: 'raw_router', calls: 4, input: 2000, cacheRead: 1000 }], summary: { input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 } })
})

describe('pipeline graph', () => {
  it('[R-PROV-24] the pure rules: a pool is two or more frequent background tasks on one model, and families are compared as declared', () => {
    const route = (t: string) => ({ raw_router: r('a', 'm'), queue_resolver: r('a', 'm'), session_summarizer: r('a', 'n') }[t])
    expect([...cachePool(route as never, TASKS)].sort()).toEqual(['queue_resolver', 'raw_router'])
    expect(sameFamily(r('a', 'm', 'GPT '), r('b', 'n', 'gpt'))).toBe(true)
    expect(sameFamily(r('a', 'm'), r('b', 'n'))).toBe(false)
    expect(sameFamily(r('a', 'm', 'gpt'), r('b', 'n', 'claude'))).toBe(false)
  })

  it('[R-PROV-24] all eight tasks are nodes with their route and cache numbers; same-family rigor and compiler draw a warning; a CLI on a frequent task is flagged', async () => {
    render(<SettingsDialog />)
    const graph = await screen.findByTestId('flow-graph')
    expect(within(graph).getAllByRole('button')).toHaveLength(8)
    expect(screen.getByRole('button', { name: 'Chat answers' })).toHaveTextContent('api · x-1')
    expect(await screen.findByTestId('cache-chat_primary')).toHaveTextContent('80% · saves 720')
    expect(screen.getByTestId('cache-raw_router')).toHaveTextContent('50% · saves 900')
    expect(screen.getByTestId('cache-wiki_compiler')).toHaveTextContent('No cache data yet')
    expect(screen.getByTestId('family-warning-line')).toBeInTheDocument()
    expect(screen.getByTestId('family-warning')).toBeInTheDocument()
    // The CLI-backed frequent task carries the latency hint; the others do not.
    expect(screen.getByRole('button', { name: 'Question matching' }).querySelector('[data-testid="cli-latency"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Chat answers' }).querySelector('[data-testid="cli-latency"]')).toBeNull()
    // The two CLI tasks share one model, so they sit in one cache pool; the toggle hides the marking.
    expect(screen.getByRole('button', { name: 'Source routing' })).toHaveAttribute('data-pool', 'true')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cache pools' }))
    expect(screen.getByRole('button', { name: 'Source routing' })).not.toHaveAttribute('data-pool')
  })

  it('[R-PROV-24] different declared families draw no warning', async () => {
    vi.mocked(fake().settings.get).mockResolvedValue(view({ routing: { ...view().routing, adversarial_auditor: r('api', 'x-2', 'claude') } }))
    render(<SettingsDialog />)
    await screen.findByTestId('flow-graph')
    expect(screen.queryByTestId('family-warning')).not.toBeInTheDocument()
  })

  it('[R-PROV-24] the project view shows inherited and overridden nodes, saves an override apart from the default, and “Use the shared default” clears it', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findByTestId('flow-graph')
    await user.click(screen.getByRole('button', { name: 'This project only' }))
    expect(screen.getByRole('button', { name: 'Source routing' })).toHaveTextContent('Overridden')
    expect(screen.getByRole('button', { name: 'Chat answers' })).toHaveTextContent('Inherited')
    await user.click(screen.getByRole('button', { name: 'Chat answers' }))
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.selectOptions(screen.getByLabelText('Chat answers · Provider'), 'claude_cli')
    expect(fake().settings.setRoute).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Chat answers · Model'), 'only-here{Enter}')
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'project', route: r('claude_cli', 'only-here') })
    await user.click(screen.getByRole('button', { name: 'Source routing' }))
    await user.click(screen.getByRole('button', { name: 'Use the shared default' }))
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'raw_router', scope: 'project', route: null })
  })

  it('[R-PROV-24] the presets only reuse routes that exist: “Single model” copies the chat route to every task, “Cost tiered” puts the light tasks on one model', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findByTestId('flow-graph')
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.click(screen.getByRole('button', { name: 'Cost tiered' }))
    const calls = vi.mocked(fake().settings.setRoute).mock.calls.map(([c]) => c)
    expect(calls.map((c) => c.task).sort()).toEqual(['queue_resolver', 'raw_router', 'session_summarizer'])
    expect(new Set(calls.map((c) => JSON.stringify(c.route))).size).toBe(1)
    expect(calls[0]!.route).toEqual(r('claude_cli', 'm-small'))
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.click(screen.getByRole('button', { name: 'Single model' }))
    const all = vi.mocked(fake().settings.setRoute).mock.calls.map(([c]) => c)
    expect(all).toHaveLength(7)
    expect(all.every((c) => JSON.stringify(c.route) === JSON.stringify(r('api', 'x-1')) && c.scope === 'global')).toBe(true)
  })

  it('[R-PROV-23] a provider shows how many models are stored and refreshes its list on request; a failed refresh says why and keeps the old list', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.refreshModels).mockResolvedValueOnce({ ok: false, models: ['x-1', 'x-2'], fetchedAt: '', detail: 'offline' })
    render(<SettingsDialog />)
    const cards = await screen.findAllByTestId('provider-card')
    expect(within(cards[1]!).getByTestId('model-count')).toHaveTextContent('2 models')
    await user.click(within(cards[1]!).getByRole('button', { name: 'Refresh the model list · api' }))
    expect(fake().settings.refreshModels).toHaveBeenCalledWith('api')
    await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ tone: 'warn', title: 'Could not refresh the model list', detail: 'offline' }))
    expect(within((await screen.findAllByTestId('provider-card'))[1]!).getByTestId('model-count')).toHaveTextContent('2 models')
  })
})

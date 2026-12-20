import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { ModelCapsule } from '../../src/renderer/shell/ModelCapsule'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useToasts } from '../../src/renderer/store/toasts'
import type { SettingsView } from '../../src/shared/settings'
import { fake } from './fake-sinter'

const TASKS = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision', 'evidence_auditor', 'adversarial_auditor'] as const
const r = (provider: string, model: string) => ({ provider, model })
const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', dialect: 'claude', models: ['opus', 'sonnet'], key: 'not_needed', scope: 'global' },
    { id: 'codex_cli', type: 'cli', command: 'codex', dialect: 'codex', models: ['gpt-5'], key: 'not_needed', scope: 'global' }
  ],
  routing: { chat_primary: r('claude_cli', 'opus'), raw_router: r('claude_cli', 'sonnet') },
  overrides: null,
  tasks: [...TASKS],
  errors: [],
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useSettingsDialog.setState({ open: false, task: null })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
})

describe('main model in the status bar', () => {
  it('[R-PROV-28] shows the main model, and one pick switches it without opening Settings (only the main task moves unless every task follows it)', async () => {
    const user = userEvent.setup()
    render(<ModelCapsule />)
    const button = await screen.findByRole('button', { name: 'Main model of this workspace' })
    expect(button).toHaveTextContent('Claude CLI · opus')
    await user.click(button)
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'gpt-5' }))
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledTimes(1))
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: r('codex_cli', 'gpt-5') })
    expect(useSettingsDialog.getState().open).toBe(false)
  })

  it('[R-PROV-28] when every task follows the main model, the pick moves them all; with a project route for the chat task it is written to the project', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ routing: { chat_primary: r('claude_cli', 'opus') }, overrides: { chat_primary: r('claude_cli', 'sonnet') } }))
    render(<ModelCapsule />)
    expect(await screen.findByRole('button', { name: 'Main model of this workspace' })).toHaveTextContent('Claude CLI · sonnet')
    await user.click(screen.getByRole('button', { name: 'Main model of this workspace' }))
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'gpt-5' }))
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalled())
    const calls = vi.mocked(fake().settings.setRoute).mock.calls.map(([c]) => c)
    expect(calls.every((c) => c.scope === 'project')).toBe(true)
    expect(calls.map((c) => c.task)).toEqual(expect.arrayContaining(['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision']))
  })

  it('[R-PROV-28] a failed switch says so and shows what is on disk; the capsule follows Settings once the dialog closes', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.setRoute).mockRejectedValueOnce(new Error('disk full'))
    render(<ModelCapsule />)
    await user.click(await screen.findByRole('button', { name: 'Main model of this workspace' }))
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'gpt-5' }))
    await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ tone: 'error', title: 'The main model could not be switched', detail: 'disk full' }))
    // Settings changed the route while the dialog was open.
    act(() => useSettingsDialog.setState({ open: true }))
    vi.mocked(fake().settings.get).mockResolvedValue(view({ routing: { chat_primary: r('codex_cli', 'gpt-5') } }))
    act(() => useSettingsDialog.setState({ open: false }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Main model of this workspace' })).toHaveTextContent('Codex CLI · gpt-5'))
  })
})

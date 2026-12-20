import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { guessProtocol, SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import type { SettingsView } from '../../src/shared/settings'
import { fake } from './fake-sinter'

const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  secure: true,
  providers: [
    { id: 'claude_cli', type: 'cli', command: 'claude', dialect: 'claude', models: ['claude-opus-5-5', 'claude-haiku-5-5'], key: 'not_needed', scope: 'global' },
    { id: 'direct_api', type: 'api_key', protocol: 'anthropic', key: 'saved', keyTail: 'c4Zq', scope: 'global' },
    { id: 'viaenv', type: 'api_key', protocol: 'openai_compatible', api_key_env: 'OPENAI_API_KEY', key: 'env', scope: 'global' },
    { id: 'codex_cli', type: 'cli', command: 'codex', dialect: 'codex', models: ['gpt-6.3-astra'], key: 'not_needed', scope: 'global' }
  ],
  routing: { chat_primary: { provider: 'claude_cli', model: 'claude-opus-4-6' } },
  overrides: { raw_router: { provider: 'direct_api', model: 'claude-haiku-4-5' } },
  tasks: ['chat_primary', 'raw_router'],
  errors: [],
  ...over
})

describe('settings dialog', () => {
  beforeEach(async () => {
    await setLanguage('en')
    useSettingsDialog.setState({ open: true })
    vi.mocked(fake().settings.get).mockResolvedValue(view())
  })

  it('[R-PROV-18] a key is only ever guessed from its prefix, and the format stays the user’s to change', () => {
    expect(guessProtocol('sk-ant-api03-abc')).toBe('anthropic')
    expect(guessProtocol('sk-proj-abc')).toBe('openai_compatible')
    expect(guessProtocol('')).toBeNull()
  })

  it('[R-PROV-17] lists providers with their key source and never shows a key', async () => {
    render(<SettingsDialog />)
    const cards = await screen.findAllByTestId('provider-card')
    expect(cards).toHaveLength(4)
    expect(cards[1]).toHaveTextContent('saved in keychain · ends …c4Zq')
    expect(cards[2]).toHaveTextContent('Using environment variable OPENAI_API_KEY')
    expect(within(cards[0]!).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })

  it('[R-PROV-18] adding an Anthropic key switches the format, tests the connection and saves it with that key', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.test).mockResolvedValue({ ok: true, detail: '42 models' })
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'work_claude')
    await user.type(within(form).getByLabelText(/API key/), 'sk-ant-secret')
    expect(within(form).getByLabelText('API format')).toHaveValue('anthropic')
    expect(within(form).getByLabelText(/API key/)).toHaveAttribute('type', 'password')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(await within(form).findByRole('status')).toHaveTextContent('Connected · 42 models')
    expect(fake().settings.test).toHaveBeenCalledWith({ id: 'work_claude', type: 'api_key', protocol: 'anthropic', base_url: '', api_key: 'sk-ant-secret' })
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fake().settings.saveProvider).toHaveBeenCalledWith({ type: 'api_key', id: 'work_claude', scope: 'global', protocol: 'anthropic', base_url: '', api_key: 'sk-ant-secret' }))
  })

  it('[R-PROV-18] a format picked by hand is not overridden, and a bad name blocks saving', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.selectOptions(within(form).getByLabelText('API format'), 'openai_compatible')
    await user.type(within(form).getByLabelText(/API key/), 'sk-ant-xyz')
    expect(within(form).getByLabelText('API format')).toHaveValue('openai_compatible')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'Bad Name')
    expect(within(form).getByText(/lowercase letters/)).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('[R-PROV-18] without secure storage keys cannot be typed in and the reason is shown', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ secure: false }))
    render(<SettingsDialog />)
    expect(await screen.findByText(/Secure storage is not available/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '+ Add provider' }))
    expect(within(screen.getByTestId('provider-form')).getByLabelText(/API key/)).toBeDisabled()
  })

  it('[R-PROV-21] switching to a CLI of another dialect clears the model, the same dialect keeps it, and the suggestions are the tool’s own', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    const options = [...document.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'))
    expect(options).toEqual(expect.arrayContaining(['claude-opus-5-5', 'claude-haiku-5-5']))
    expect(options).not.toContain('claude-fable-5-2')
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.selectOptions(screen.getAllByLabelText('Chat answers · Provider')[0]!, 'codex_cli')
    expect(screen.getAllByLabelText('Chat answers · Model')[0]).toHaveValue('')
    expect(fake().settings.setRoute).not.toHaveBeenCalled()
  })

  it('[R-PROV-17] the default route and this project’s override are saved separately; “Use default” clears the override', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.selectOptions(screen.getAllByLabelText('Chat answers · Provider')[0]!, 'direct_api')
    expect(fake().settings.setRoute).not.toHaveBeenCalled()
    const newModel = screen.getAllByLabelText('Chat answers · Model')[0]!
    expect(newModel).toHaveValue('')
    await user.type(newModel, 'claude-opus-4-6{Enter}')
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: { provider: 'direct_api', model: 'claude-opus-4-6' } })
    const selects = screen.getAllByLabelText('Source routing · Provider')
    await user.selectOptions(selects[1]!, '')
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'raw_router', scope: 'project', route: null })
  })

  it('[R-PROV-17] a project that carries its own providers and routing says so, and one click returns it to the shared settings', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(
      view({ providers: [...view().providers, { id: 'local_magpie', type: 'gateway', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8080/v1', key: 'not_needed', scope: 'project' }] })
    )
    render(<SettingsDialog />)
    const banner = await screen.findByTestId('project-banner')
    expect(banner).toHaveTextContent('1 task routes, 1 providers')
    const magpie = screen.getAllByTestId('provider-card').find((c) => c.textContent?.includes('local_magpie'))!
    expect(magpie).toHaveTextContent('This project')
    expect(within(magpie).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: 'Use shared settings' }))
    // It asks first; nothing is dropped until the person confirms.
    expect(fake().settings.useShared).not.toHaveBeenCalled()
    expect(within(banner).getByTestId('shared-confirm')).toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: 'Cancel' }))
    expect(fake().settings.useShared).not.toHaveBeenCalled()
    await user.click(within(banner).getByRole('button', { name: 'Use shared settings' }))
    await user.click(within(within(banner).getByTestId('shared-confirm')).getByRole('button', { name: 'Use shared settings' }))
    expect(fake().settings.useShared).toHaveBeenCalled()
  })

  it('[R-PROV-17] going back to the shared settings saves a route edit that was still being typed first, and cannot be sent twice', async () => {
    const user = userEvent.setup()
    let finish!: () => void
    vi.mocked(fake().settings.get).mockResolvedValue(
      view({ providers: [...view().providers, { id: 'local_magpie', type: 'gateway', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8080/v1', key: 'not_needed', scope: 'project' } as never], overrides: { raw_router: { provider: 'claude_cli', model: 'tiny' } } })
    )
    vi.mocked(fake().settings.useShared).mockImplementation(() => new Promise<void>((r) => (finish = r)))
    vi.mocked(fake().settings.setRoute).mockClear()
    render(<SettingsDialog />)
    const banner = await screen.findByTestId('project-banner')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    const model = screen.getAllByLabelText(/· Model/).find((b) => (b as HTMLInputElement).value === 'tiny') as HTMLInputElement | undefined
    expect(model).toBeDefined()
    await user.clear(model!)
    await user.type(model!, 'tiny-2')
    await user.click(within(banner).getByRole('button', { name: 'Use shared settings' }))
    const confirm = within(banner).getByTestId('shared-confirm')
    await user.click(within(confirm).getByRole('button', { name: 'Use shared settings' }))
    expect(within(banner).getByRole('button', { name: 'Use shared settings' })).toBeDisabled()
    await user.click(within(banner).getByRole('button', { name: 'Use shared settings' }))
    expect(fake().settings.useShared).toHaveBeenCalledTimes(1)
    expect(fake().settings.setRoute).toHaveBeenCalledWith(expect.objectContaining({ task: 'raw_router', route: expect.objectContaining({ model: 'tiny-2' }) }))
    expect(vi.mocked(fake().settings.setRoute).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(fake().settings.useShared).mock.invocationCallOrder[0]!)
    finish()
  })

  it('[R-PROV-17] a project that follows the shared settings shows no banner', async () => {
    vi.mocked(fake().settings.get).mockResolvedValue(view({ overrides: {} }))
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    expect(screen.queryByTestId('project-banner')).not.toBeInTheDocument()
  })

  it('[R-PROV-17] Remove asks first, says the saved key goes too, and only removes when confirmed', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    const cards = await screen.findAllByTestId('provider-card')
    await user.click(within(cards[1]!).getByRole('button', { name: 'Remove' }))
    expect(within(cards[1]!).getByTestId('remove-confirm')).toHaveTextContent('Its API key saved in the keychain is deleted too')
    expect(fake().settings.removeProvider).not.toHaveBeenCalled()
    await user.click(within(cards[1]!).getByRole('button', { name: 'Cancel' }))
    expect(within(cards[1]!).queryByTestId('remove-confirm')).not.toBeInTheDocument()
    await user.click(within(cards[0]!).getByRole('button', { name: 'Remove' }))
    expect(within(cards[0]!).getByTestId('remove-confirm')).toHaveTextContent('Remove “claude_cli”?')
    await user.click(within(cards[0]!).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(fake().settings.removeProvider).toHaveBeenCalledWith('claude_cli'))
  })

  it('[R-PROV-17] a local gateway is added without a key, a command-line tool with just its command, and each form says what it needs', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.test).mockResolvedValue({ ok: true, detail: '3 models' })
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    let form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'local')
    await user.selectOptions(within(form).getByLabelText('Type'), 'gateway')
    expect(within(form).queryByLabelText(/API key/)).not.toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.type(within(form).getByLabelText(/^Base URL/), 'http://127.0.0.1:8080/v1')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(fake().settings.test).toHaveBeenCalledWith({ id: 'local', type: 'gateway', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8080/v1' })
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fake().settings.saveProvider).toHaveBeenCalledWith({ type: 'gateway', id: 'local', scope: 'global', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8080/v1' }))
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'codex')
    await user.selectOptions(within(form).getByLabelText('Type'), 'cli')
    expect(within(form).queryByLabelText('API format')).not.toBeInTheDocument()
    expect(within(form).queryByRole('button', { name: 'Test connection' })).not.toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.type(within(form).getByLabelText(/^Command/), 'codex')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fake().settings.saveProvider).toHaveBeenLastCalledWith({ type: 'cli', id: 'codex', scope: 'global', command: 'codex' }))
  })

  it('[R-PROV-17] Test and Save show a busy state and cannot be pressed twice; a failed save keeps the form and says why', async () => {
    const user = userEvent.setup()
    let finish!: (r: { ok: boolean; detail: string }) => void
    vi.mocked(fake().settings.test).mockImplementation(() => new Promise((r) => (finish = r)))
    vi.mocked(fake().settings.saveProvider).mockRejectedValueOnce(new Error("Error invoking remote method 'settings:saveProvider': Error: Command \"x\" was not found on your PATH"))
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'p1')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(within(form).getByRole('button', { name: 'Testing…' })).toBeDisabled()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled()
    await act(async () => finish({ ok: true, detail: '1 models' }))
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await within(form).findByRole('status')).toHaveTextContent('Command "x" was not found on your PATH')
    expect(screen.getByTestId('provider-form')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('[R-PROV-17] an older test finishing does not unlock the button of a newer test that is still running', async () => {
    const user = userEvent.setup()
    const finishers: ((r: { ok: boolean; detail: string }) => void)[] = []
    vi.mocked(fake().settings.test).mockImplementation(() => new Promise((r) => finishers.push(r)))
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'p1')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(within(form).getByRole('button', { name: 'Testing…' })).toBeDisabled()
    // Editing a field makes the running test's answer stale and frees the button for a new one.
    await user.type(within(form).getAllByRole('textbox')[0]!, 'x')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(finishers).toHaveLength(2)
    await act(async () => finishers[0]!({ ok: true, detail: 'old' }))
    expect(within(form).getByRole('button', { name: 'Testing…' })).toBeDisabled()
    await act(async () => finishers[1]!({ ok: true, detail: 'new' }))
    expect(within(form).getByRole('button', { name: 'Test connection' })).toBeEnabled()
  })

  it('[R-PROV-17] a provider this project defines can be edited, and a new one can be made project-only', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ providers: [...view().providers, { id: 'edge', type: 'gateway', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:1/v1', key: 'not_needed', scope: 'project' }] }))
    render(<SettingsDialog />)
    const edge = (await screen.findAllByTestId('provider-card')).find((c) => c.textContent?.includes('edge'))!
    await user.click(within(edge).getByRole('button', { name: 'Edit' }))
    const form = screen.getByTestId('provider-form')
    expect(within(form).getByLabelText('Type')).toBeDisabled()
    await user.clear(within(form).getByLabelText(/^Base URL/))
    await user.type(within(form).getByLabelText(/^Base URL/), 'http://127.0.0.1:2/v1')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fake().settings.saveProvider).toHaveBeenCalledWith({ type: 'gateway', id: 'edge', scope: 'project', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:2/v1' }))
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    expect(within(screen.getByTestId('provider-form')).getByLabelText('Applies to')).toHaveValue('global')
  })

  it('[R-PROV-17] the routing table shows readable task names with a one-line purpose, and a Family column', async () => {
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    expect(screen.getAllByText('Chat answers').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Answers your questions in a session.').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('columnheader', { name: 'Family' }).length).toBe(2)
  })

  it('[R-PROV-17] model and family are saved on Enter, on leaving the box, and when the dialog is closed with Escape or ×', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view({ tasks: ['chat_primary', 'wiki_compiler'], routing: { chat_primary: { provider: 'claude_cli', model: 'claude-opus-4-6' }, wiki_compiler: { provider: 'claude_cli', model: 'sonnet' } }, overrides: null }))
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    const model = screen.getByLabelText('Chat answers · Model')
    await user.clear(model)
    await user.type(model, 'opus-5{Enter}')
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: { provider: 'claude_cli', model: 'opus-5' } }))
    const family = screen.getByLabelText('Concept notes · Family')
    await user.type(family, 'claude')
    await user.tab()
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'wiki_compiler', scope: 'global', route: { provider: 'claude_cli', model: 'sonnet', family: 'claude' } }))
    vi.mocked(fake().settings.setRoute).mockClear()
    const again = screen.getByLabelText('Chat answers · Family')
    await user.type(again, 'gpt')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: { provider: 'claude_cli', model: 'opus-5', family: 'gpt' } }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('[R-PROV-17] saving the model does not rebuild the family box, so Tab from one to the other keeps the cursor', async () => {
    const user = userEvent.setup()
    let current = view({ tasks: ['chat_primary'], routing: { chat_primary: { provider: 'claude_cli', model: 'old' } }, overrides: null })
    vi.mocked(fake().settings.get).mockImplementation(async () => current)
    vi.mocked(fake().settings.setRoute).mockImplementation(async (input) => {
      const route = (input as { route: { provider: string; model: string } }).route
      current = { ...current, routing: { chat_primary: route } }
    })
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    fireEvent.click(screen.getByRole('tab', { name: 'Task models' }))
    const model = screen.getByLabelText('Chat answers · Model')
    await user.clear(model)
    await user.type(model, 'new')
    await user.tab()
    await waitFor(() => expect(fake().settings.setRoute).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByLabelText('Chat answers · Model')).toHaveValue('new'))
    expect(screen.getByLabelText('Chat answers · Family')).toHaveFocus()
  })

  it('[R-PROV-17] the form says what is required, and a test result is dropped as soon as the settings it tested change', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.test).mockResolvedValue({ ok: true, detail: '3 models' })
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    expect(within(form).getByText('* required')).toBeInTheDocument()
    await user.type(within(form).getAllByRole('textbox')[0]!, 'local')
    await user.selectOptions(within(form).getByLabelText('Type'), 'gateway')
    await user.type(within(form).getByLabelText(/^Base URL/), 'http://127.0.0.1:8080/v1')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(await within(form).findByRole('status')).toHaveTextContent('3 models')
    await user.type(within(form).getByLabelText(/^Base URL/), '2')
    expect(within(form).getByRole('status')).not.toHaveTextContent('3 models')
  })

  it('[R-PROV-17] a settings load that fails offers a retry instead of an empty dialog', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockRejectedValueOnce(new Error('disk'))
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: /Could not load the settings/ }))
    expect((await screen.findAllByTestId('provider-card')).length).toBeGreaterThan(0)
  })

  it('[R-PROV-17] closes with Escape', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('settings dialog tabs, templates and focus', () => {
  beforeEach(async () => {
    await setLanguage('en')
    localStorage.clear()
    useSettingsDialog.setState({ open: true, task: null })
    vi.mocked(fake().settings.get).mockResolvedValue(view())
  })

  it('[R-PROV-20] providers and task models are two tabs; the provider tab also lists every provider’s health and the browser search engine', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    expect(screen.getByRole('tab', { name: 'AI providers' })).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('settings-panel-providers')).toBeVisible()
    expect(document.getElementById('settings-panel-routing')).not.toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Task models' }))
    expect(document.getElementById('settings-panel-routing')).toBeVisible()
    expect(document.getElementById('settings-panel-providers')).not.toBeVisible()
    // The routing rows show the task's name and purpose, never its internal key.
    expect(screen.queryByText('chat_primary')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'General' }))
    await user.selectOptions(screen.getByLabelText('Search engine for words typed in the address box'), 'duckduckgo')
    expect(localStorage.getItem('sinter.searchEngine')).toBe('duckduckgo')
    await user.click(screen.getByRole('tab', { name: 'AI providers' }))
    expect(screen.getByText(/stored on this computer only/)).toBeInTheDocument()
  })

  it('[R-PROV-20] a template fills in the kind, format and address with a free name', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    await user.click(screen.getByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.click(within(form).getByRole('button', { name: 'DeepSeek' }))
    expect(within(form).getByLabelText(/^Name/)).toHaveValue('deepseek')
    expect(within(form).getByLabelText(/^Address|^URL|Base/i)).toHaveValue('https://api.deepseek.com/v1')
    await user.click(within(form).getByRole('button', { name: 'Claude CLI' }))
    expect(within(form).getByLabelText(/^Command/)).toHaveValue('claude')
  })

  it('[R-PROV-20] opened for a task, the dialog shows the task models tab with that row lit', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    useSettingsDialog.setState({ open: true, task: 'raw_router' })
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    expect(screen.getByRole('tab', { name: 'Task models' })).toHaveAttribute('aria-selected', 'true')
    const lit = document.querySelector('tr[data-lit="true"]')
    expect(lit).toHaveAttribute('data-task', 'raw_router')
    expect(scroll).toHaveBeenCalled()
  })

  it('[R-PROV-20] a saved route says so beside its row, and the model box offers the models already used', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    await user.click(screen.getByRole('tab', { name: 'Task models' }))
    // Models already used with a provider are offered, plus the ones its own CLI lists; a hosted API gets nothing made up.
    const offered = (id: string) => [...document.querySelectorAll(`#${id} option`)].map((o) => (o as HTMLOptionElement).value)
    expect(offered('settings-models-global-chat_primary')).toEqual(expect.arrayContaining(['claude-opus-4-6', 'claude-opus-5-5']))
    expect(offered('settings-models-project-raw_router')).toEqual(['claude-haiku-4-5'])
    expect(offered('settings-models-global-chat_primary')).not.toContain('gpt-5')
    vi.mocked(fake().settings.setRoute).mockClear()
    await user.selectOptions(screen.getAllByLabelText('Chat answers · Provider')[0]!, 'direct_api')
    expect(fake().settings.setRoute).not.toHaveBeenCalled()
    const newModel = screen.getAllByLabelText('Chat answers · Model')[0]!
    expect(newModel).toHaveValue('')
    await user.type(newModel, 'claude-opus-4-6{Enter}')
    expect(await screen.findAllByText('Saved')).not.toHaveLength(0)
  })
})

describe('settings dialog open for another task', () => {
  it('[R-PROV-21] asking for a task while the dialog is open, and changing a provider\u2019s kind, both clear what no longer applies', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.get).mockResolvedValue(view())
    useSettingsDialog.setState({ open: true, task: null })
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    expect(screen.getByRole('tab', { name: 'AI providers' })).toHaveAttribute('aria-selected', 'true')
    act(() => useSettingsDialog.getState().show('raw_router'))
    expect(await screen.findByRole('tab', { name: 'Task models' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'AI providers' }))
    await user.click(screen.getByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.click(within(form).getByRole('button', { name: 'Local gateway' }))
    vi.mocked(fake().settings.test).mockResolvedValue({ ok: true, detail: '3 models' } as never)
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(await within(form).findByText(/Connected/)).toBeInTheDocument()
    await user.selectOptions(within(form).getByLabelText('Type'), 'api_key')
    expect(within(form).queryByText(/Connected/)).not.toBeInTheDocument()
  })
})

it('[R-PROV-21] keeps an edited provider visible until discard is confirmed', async () => {
  const user = userEvent.setup()
  await setLanguage('en')
  useSettingsDialog.setState({ open: true, task: null })
  vi.mocked(fake().settings.get).mockResolvedValue(view())
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
  const form = screen.getByTestId('provider-form')
  await user.type(within(form).getAllByRole('textbox')[0]!, 'abc')
  await user.keyboard('{Escape}')
  expect(screen.getByTestId('provider-form')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

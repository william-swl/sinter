import { render, screen, waitFor, within } from '@testing-library/react'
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
    { id: 'claude_cli', type: 'cli', command: 'claude', key: 'not_needed', scope: 'global' },
    { id: 'direct_api', type: 'api_key', protocol: 'anthropic', key: 'saved', keyTail: 'c4Zq', scope: 'global' },
    { id: 'viaenv', type: 'api_key', protocol: 'openai_compatible', api_key_env: 'OPENAI_API_KEY', key: 'env', scope: 'global' }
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
    expect(cards).toHaveLength(3)
    expect(cards[1]).toHaveTextContent('saved in keychain · ends …c4Zq')
    expect(cards[2]).toHaveTextContent('Using environment variable OPENAI_API_KEY')
    expect(within(cards[0]!).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('[R-PROV-18] adding an Anthropic key switches the format, tests the connection and saves it with that key', async () => {
    const user = userEvent.setup()
    vi.mocked(fake().settings.test).mockResolvedValue({ ok: true, detail: '42 models' })
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.type(within(form).getAllByRole('textbox')[0]!, 'work_claude')
    await user.type(within(form).getByLabelText(/API key/), 'sk-ant-secret')
    expect(within(form).getByRole('combobox')).toHaveValue('anthropic')
    expect(within(form).getByLabelText(/API key/)).toHaveAttribute('type', 'password')
    await user.click(within(form).getByRole('button', { name: 'Test connection' }))
    expect(await within(form).findByRole('status')).toHaveTextContent('Connected · 42 models')
    expect(fake().settings.test).toHaveBeenCalledWith({ id: 'work_claude', protocol: 'anthropic', base_url: '', api_key: 'sk-ant-secret' })
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fake().settings.saveProvider).toHaveBeenCalledWith({ id: 'work_claude', protocol: 'anthropic', base_url: '', api_key: 'sk-ant-secret', type: 'api_key' }))
  })

  it('[R-PROV-18] a format picked by hand is not overridden, and a bad name blocks saving', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await user.click(await screen.findByRole('button', { name: '+ Add provider' }))
    const form = screen.getByTestId('provider-form')
    await user.selectOptions(within(form).getByRole('combobox'), 'openai_compatible')
    await user.type(within(form).getByLabelText(/API key/), 'sk-ant-xyz')
    expect(within(form).getByRole('combobox')).toHaveValue('openai_compatible')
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

  it('[R-PROV-17] the default route and this project’s override are saved separately; “Use default” clears the override', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    await user.selectOptions(screen.getAllByLabelText('chat_primary Provider')[0]!, 'direct_api')
    expect(fake().settings.setRoute).toHaveBeenCalledWith({ task: 'chat_primary', scope: 'global', route: { provider: 'direct_api', model: 'claude-opus-4-6' } })
    const selects = screen.getAllByLabelText('raw_router Provider')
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
    expect(within(magpie).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: 'Use shared settings' }))
    expect(fake().settings.useShared).toHaveBeenCalled()
  })

  it('[R-PROV-17] a project that follows the shared settings shows no banner', async () => {
    vi.mocked(fake().settings.get).mockResolvedValue(view({ overrides: {} }))
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    expect(screen.queryByTestId('project-banner')).not.toBeInTheDocument()
  })

  it('[R-PROV-17] closes with Escape', async () => {
    const user = userEvent.setup()
    render(<SettingsDialog />)
    await screen.findAllByTestId('provider-card')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { Actions } from '../../src/renderer/overlays/Actions'
import { TopBar } from '../../src/renderer/shell/TopBar'
import { useOverlayRequest } from '../../src/renderer/store/overlay'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { ProviderPanel } from '../../src/renderer/workspace/ProviderPanel'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView() })
  useSettingsDialog.setState({ open: false })
  useOverlayRequest.setState({ request: null })
})

it('[R-PROV-07] the provider panel can re-check on demand and opens the settings', () => {
  useWorkspace.setState({ providers: { providers: [{ id: 'claude_cli', type: 'cli', ok: true, detail: 'v1' }], circuit: { open: false }, configErrors: [], models: {} } })
  render(<ProviderPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Re-check' }))
  expect(fake().providers.recheck).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
  expect(useSettingsDialog.getState().open).toBe(true)
})

it('[R-BRIEF-01] the research brief has its own button in the top bar, not only a ⌘K command', async () => {
  const bar = { theme: 'dark' as const, onToggleTheme: () => {}, showLeftToggle: false, showRightToggle: false, onToggleLeft: () => {}, onToggleRight: () => {} }
  render(
    <>
      <TopBar compiler={<span />} {...bar} />
      <Actions />
    </>
  )
  vi.mocked(fake().brief.preview).mockResolvedValue({ title: 'Brief', markdown: '# Brief', hash: 'h', flagged: 0 })
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Research Brief…' })))
  expect(await screen.findByRole('dialog', { name: 'Research Brief…' })).toBeInTheDocument()
  expect(useOverlayRequest.getState().request).toBeNull()
})

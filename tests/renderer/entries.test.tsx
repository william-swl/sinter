import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  const { container, rerender } = render(<ProviderPanel />)
  // Everything works, so the strip is not there at all; the settings dialog lists the healthy ones (full).
  expect(container).toBeEmptyDOMElement()
  rerender(<ProviderPanel full />)
  expect(screen.getByTestId('provider-panel')).toHaveTextContent('claude_cli')
  cleanup()
  useWorkspace.setState({ providers: { providers: [{ id: 'claude_cli', type: 'cli', ok: false, detail: 'x' }], circuit: { open: false }, configErrors: [], models: {} } })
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

it('[R-PROV-07] a provider problem, a config error or an open circuit opens the details by itself; they close again when it is fixed', () => {
  const healthy = { providers: [{ id: 'claude_cli', type: 'cli' as const, ok: true as const, detail: 'v1' }], circuit: { open: false as const }, configErrors: [], models: {} }
  useWorkspace.setState({ providers: { ...healthy, providers: [{ id: 'claude_cli', type: 'cli', ok: false, detail: 'x' }] } })
  const { rerender } = render(<ProviderPanel />)
  expect(screen.queryByTestId('provider-summary')).not.toBeInTheDocument()
  expect(screen.getByTestId('provider-panel')).toBeInTheDocument()
  act(() => useWorkspace.setState({ providers: { ...healthy, configErrors: ['config.yaml: bad'] } }))
  rerender(<ProviderPanel />)
  expect(screen.getByTestId('provider-panel')).toHaveTextContent('config.yaml: bad')
  // The strip folds to one line on request, and goes away once everything works again.
  fireEvent.click(screen.getByRole('button', { name: 'Hide provider details' }))
  expect(screen.getByTestId('provider-summary')).toBeInTheDocument()
  act(() => useWorkspace.setState({ providers: healthy }))
  rerender(<ProviderPanel />)
  expect(screen.queryByTestId('provider-summary')).not.toBeInTheDocument()
  expect(screen.queryByTestId('provider-panel')).not.toBeInTheDocument()
})

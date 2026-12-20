import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { search } from '../../src/renderer/overlays/search'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import type { SettingsView } from '../../src/shared/settings'
import { fake } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useSettingsDialog.setState({ open: true })
  const view: SettingsView = {
    secure: true,
    providers: [{ id: 'direct_api', type: 'api_key', protocol: 'anthropic', key: 'saved', keyTail: 'c4Zq', scope: 'global' }],
    routing: {},
    overrides: {},
    tasks: ['chat_primary'],
    errors: []
  }
  vi.mocked(fake().settings.get).mockResolvedValue(view)
})

it('[R-DESK-09] a match on the label is not lowered by the entry having a detail', () => {
  const entries = [
    { label: 'alpha', detail: 'zzz', value: 'a', group: 'g' },
    { label: 'zzz', value: 'b', group: 'g' }
  ]
  const [first, second] = search('alpha', entries, ['g'])
  expect(first?.value).toBe('a')
  expect(second).toBeUndefined()
  const same = search('zzz', entries, ['g'])
  expect(same[0]?.value).toBe('b')
})

it('[R-PROV-17] the settings tabs move with the arrow keys and only the current one is in the tab order', async () => {
  const user = userEvent.setup()
  render(<SettingsDialog />)
  const pipeline = await screen.findByRole('tab', { name: 'AI pipeline' })
  expect(pipeline).toHaveAttribute('tabindex', '0')
  pipeline.focus()
  await user.keyboard('{ArrowRight}')
  const general = screen.getByRole('tab', { selected: true })
  expect(general).toHaveFocus()
  expect(general).toHaveAttribute('id', 'settings-tab-general')
  expect(pipeline).toHaveAttribute('tabindex', '-1')
  await user.keyboard('{Home}')
  expect(screen.getByRole('tab', { selected: true })).toHaveAttribute('id', 'settings-tab-pipeline')
})

it('[R-PROV-17] the remove question focuses Cancel and Escape takes it back without closing the dialog', async () => {
  const user = userEvent.setup()
  render(<SettingsDialog />)
  await user.click(await screen.findByRole('button', { name: 'Remove' }))
  expect(screen.getByTestId('remove-confirm')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('remove-confirm')).not.toBeInTheDocument()
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { Backlinks } from '../../src/renderer/editor/Backlinks'
import { useCitations } from '../../src/renderer/editor/shared'
import { setLanguage } from '../../src/renderer/i18n'
import { SettingsDialog } from '../../src/renderer/settings/SettingsDialog'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SettingsView } from '../../src/shared/settings'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
})

const claim = { id: 'cl_1', title: 'A claim', status: 'hypothesis' as const, slug: 'k', file: 'claims/k.md', evidence_light: 'pending' as const, rigor_light: 'untested' as const, impact_alert: false, related_concepts: ['c_01'] }

it('[R-DESK-18] the backlinks open by themselves when something appears and close when it goes, until the person chooses', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ claims: [] }) })
  render(<Backlinks conceptId="c_01" />)
  const details = screen.getByTestId('backlinks') as HTMLDetailsElement
  expect(details.open).toBe(false)
  act(() => useWorkspace.setState({ view: sampleView({ claims: [claim] }) }))
  expect(details.open).toBe(true)
  act(() => useWorkspace.setState({ view: sampleView({ claims: [] }) }))
  expect(details.open).toBe(false)
  // One click is a choice: from then on it stays as the person left it.
  await user.click(screen.getByText('Related'))
  expect(details.open).toBe(true)
  act(() => useWorkspace.setState({ view: sampleView({ claims: [claim] }) }))
  act(() => useWorkspace.setState({ view: sampleView({ claims: [] }) }))
  expect(details.open).toBe(true)
})

it('[R-DESK-26] the citation badges of an earlier text are not shown for the text after an edit, until its own check is in', async () => {
  const answers: ((c: never[]) => void)[] = []
  vi.mocked(fake().source.citations).mockImplementation(() => new Promise((r) => answers.push(r as never)))
  const { result, rerender } = renderHook(({ text }) => useCitations(text, true), { initialProps: { text: 'a [^x#1]' } })
  await waitFor(() => expect(answers).toHaveLength(1))
  await act(async () => answers[0]!([{ raw: '[^x#1]', source: 'x', chunkId: '1', page: null, status: 'valid' }] as never))
  expect(result.current).toHaveLength(1)
  rerender({ text: 'a [^x#1] and more' })
  expect(result.current).toHaveLength(0)
  await waitFor(() => expect(answers).toHaveLength(2))
  await act(async () => answers[1]!([{ raw: '[^x#1]', source: 'x', chunkId: '1', page: null, status: 'valid' }] as never))
  expect(result.current).toHaveLength(1)
})

it('[R-PROV-19] a task named while the dialog is open switches to the routing tab at once when no provider form holds changes', async () => {
  const view: SettingsView = { secure: true, providers: [], routing: {}, overrides: {}, tasks: ['chat_primary'], errors: [] }
  vi.mocked(fake().settings.get).mockResolvedValue(view)
  useSettingsDialog.setState({ open: true, task: null })
  render(<SettingsDialog />)
  expect(await screen.findByRole('tab', { name: 'AI providers', selected: true })).toBeInTheDocument()
  act(() => useSettingsDialog.getState().show('chat_primary'))
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Task models', selected: true })).toBeInTheDocument())
  expect(screen.queryByTestId('discard-ask')).not.toBeInTheDocument()
})

it('[R-PROV-19] naming the same task again after leaving the routing tab switches back to it', async () => {
  const view: SettingsView = { secure: true, providers: [], routing: {}, overrides: {}, tasks: ['chat_primary'], errors: [] }
  vi.mocked(fake().settings.get).mockResolvedValue(view)
  useSettingsDialog.setState({ open: true, task: null })
  render(<SettingsDialog />)
  await screen.findByRole('tab', { name: 'AI providers', selected: true })
  act(() => useSettingsDialog.getState().show('chat_primary'))
  await screen.findByRole('tab', { name: 'Task models', selected: true })
  await userEvent.setup().click(screen.getByRole('tab', { name: 'AI providers' }))
  expect(screen.getByRole('tab', { name: 'AI providers', selected: true })).toBeInTheDocument()
  act(() => useSettingsDialog.getState().show('chat_primary'))
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Task models', selected: true })).toBeInTheDocument())
})

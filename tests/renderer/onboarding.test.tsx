import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { NoSession } from '../../src/renderer/chat/NoSession'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

const empty = { secure: true, providers: [], routing: {}, overrides: null, tasks: [], errors: [] }

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView({ raw: [] }), providers: null })
  useSettingsDialog.setState({ open: false })
})

it('[R-DESK-19] with no model configured the empty page shows three steps and makes “Configure a model first” the main action', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().settings.get).mockResolvedValue(empty as never)
  render(<NoSession onOpenQueue={() => {}} />)
  const steps = await screen.findByTestId('onboarding')
  expect(steps).toHaveTextContent('1. Configure a model')
  expect(steps).toHaveTextContent('2. Import a source')
  expect(steps).toHaveTextContent('Start exploring')
  expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('Configure a model')
  await user.click(screen.getByRole('button', { name: 'Configure a model first' }))
  expect(useSettingsDialog.getState().open).toBe(true)
  expect(screen.getByRole('button', { name: 'Open queue' })).not.toHaveClass('l-btn-primary')
})

it('[R-DESK-19] once a model is ready the steps move on: importing a source is the main action, then the queue; with all three done the steps are gone', async () => {
  useWorkspace.setState({ view: sampleView({ raw: [], sessions: [] }) })
  const { unmount } = render(<NoSession onOpenQueue={() => {}} />)
  const steps = await screen.findByTestId('onboarding')
  expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('Import a source')
  // A finished step turns green with a tick instead of being struck through.
  expect(steps.querySelector('li')).toHaveAttribute('data-done')
  expect(steps.querySelector('li')).toHaveClass('text-mastered')
  expect(screen.queryByRole('button', { name: 'Configure a model first' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Ingest/ })).toHaveClass('l-btn-primary')
  unmount()
  useWorkspace.setState({ view: sampleView({ sessions: [] }) })
  const second = render(<NoSession onOpenQueue={() => {}} />)
  expect((await screen.findByTestId('onboarding')).querySelector('[aria-current="step"]')).toHaveTextContent('Start exploring')
  expect(screen.getByRole('button', { name: 'Open queue' })).toHaveClass('l-btn-primary')
  second.unmount()
  useWorkspace.setState({ view: sampleView() })
  render(<NoSession onOpenQueue={() => {}} />)
  await waitFor(() => expect(fake().settings.get).toHaveBeenCalled())
  expect(screen.queryByTestId('onboarding')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Open queue' })).toHaveClass('l-btn-primary')
})

it('[R-DESK-19] no button is the main one until the model setup is known, a failed check offers a retry, and closing the settings reads it again', async () => {
  const user = userEvent.setup()
  let release!: (v: never) => void
  vi.mocked(fake().settings.get).mockImplementationOnce(() => new Promise((r) => (release = r as never)))
  render(<NoSession onOpenQueue={() => {}} />)
  expect(screen.getByRole('button', { name: 'Open queue' })).not.toHaveClass('l-btn-primary')
  expect(screen.getByRole('button', { name: /Ingest/ })).not.toHaveClass('l-btn-primary')
  release(empty as never)
  expect(await screen.findByTestId('onboarding')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Configure a model first' })).toHaveClass('l-btn-primary')
  // The dialog opens and closes; the setup is read once more and the steps follow it.
  vi.mocked(fake().settings.get).mockRejectedValueOnce(new Error('x'))
  const { act } = await import('@testing-library/react')
  act(() => useSettingsDialog.setState({ open: true }))
  act(() => useSettingsDialog.setState({ open: false }))
  expect(await screen.findByText('Could not check the model setup.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByText('Could not check the model setup.')).not.toBeInTheDocument())
})

it('[R-DESK-19] once a model is ready the first question can be typed right on the empty page: it is queued and opened', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [], sessions: [] }) })
  vi.mocked(fake().queue.add).mockResolvedValue({ id: 'q_new', question: 'Why?' } as never)
  const explore = vi.fn(async () => {})
  useLearning.setState({ explore } as never)
  render(<NoSession onOpenQueue={() => {}} />)
  const box = await screen.findByRole('textbox', { name: 'Ask your first question…' })
  expect(box.tagName).toBe("TEXTAREA")
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  await user.type(box, 'Why does it fail?{Enter}')
  expect(fake().queue.add).toHaveBeenCalledWith('Why does it fail?')
  expect(explore).toHaveBeenCalledWith('q_new')
})

it('[R-DESK-19] retrying a multiline question opens the same queue entry', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().queue.add).mockClear().mockResolvedValue({ id: 'q_added' } as never)
  const explore = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
  useLearning.setState({ explore })
  render(<NoSession onOpenQueue={() => {}} />)
  const box = await screen.findByRole('textbox', { name: 'Ask your first question…' })
  await user.type(box, 'First{Shift>}{Enter}{/Shift}Second{Enter}')
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(fake().queue.add).toHaveBeenCalledWith('First\nSecond')
  expect(fake().queue.add).toHaveBeenCalledTimes(1)
  expect(explore).toHaveBeenCalledTimes(2)
})

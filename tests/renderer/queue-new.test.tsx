import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { NoSession } from '../../src/renderer/chat/NoSession'
import { setLanguage } from '../../src/renderer/i18n'
import { QueueView } from '../../src/renderer/queue/QueueView'
import { useLearning } from '../../src/renderer/store/learning'
import { useNewQuestion } from '../../src/renderer/store/newQuestion'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const item = (id: string, question: string) =>
  QueueItemSchema.parse({ id, question, source: 'kickoff', status: 'open', created_at: '2026-12-13', parent_concept_id: null })

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView() })
  useLearning.setState({ queue: [item('q_1', 'Why CrossMab?'), item('q_2', 'What is T366W?')], queueFilter: 'active' })
  useNewQuestion.setState({ open: false })
  useToasts.setState({ toasts: [] })
})

it('[R-Q-09] a question can be typed into the queue: Enter adds it, the form closes, and an empty one cannot be added', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().queue.add).mockResolvedValue(item('q_3', 'How do knobs pair?'))
  render(<QueueView />)
  await user.click(screen.getByRole('button', { name: '+ New question' }))
  const box = screen.getByPlaceholderText('Type a question…')
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  await user.type(box, '  How do knobs pair?  {Enter}')
  await waitFor(() => expect(fake().queue.add).toHaveBeenCalledWith('How do knobs pair?', null))
  expect(screen.queryByTestId('new-question')).not.toBeInTheDocument()
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Question queued' })
})

it('[R-Q-09] a failed add keeps the form and the text; Escape closes it', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().queue.add).mockRejectedValue(new Error('x'))
  render(<QueueView />)
  await user.click(screen.getByRole('button', { name: '+ New question' }))
  await user.type(screen.getByPlaceholderText('Type a question…'), 'Q?{Enter}')
  await waitFor(() => expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Could not add the question' }))
  expect(screen.getByPlaceholderText('Type a question…')).toHaveValue('Q?')
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('new-question')).not.toBeInTheDocument()
})

it('[R-Q-09] the empty-session page opens the queue with the form already open', () => {
  const open = vi.fn()
  render(<NoSession onOpenQueue={open} />)
  fireEvent.click(screen.getByRole('button', { name: '+ New question' }))
  expect(open).toHaveBeenCalled()
  expect(useNewQuestion.getState().open).toBe(true)
})

it('[R-Q-09] Explore shows “Opening…” and ignores a second click until the session is open; other questions stay usable', async () => {
  let finish!: () => void
  const explore = vi.fn(() => new Promise<void>((r) => (finish = r)))
  useLearning.setState({ explore } as never)
  render(<QueueView />)
  const buttons = screen.getAllByRole('button', { name: /Explore/ })
  fireEvent.click(buttons[0]!)
  fireEvent.click(buttons[0]!)
  expect(explore).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Opening…' })).toBeDisabled()
  expect(screen.getAllByRole('button', { name: /Explore/ })).toHaveLength(1)
  await act(async () => finish())
  expect(screen.queryByRole('button', { name: 'Opening…' })).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /Explore/ })).toHaveLength(2)
})

it('[R-Q-09] a delayed failure leaves the question focused for retry or Escape', async () => {
  let reject!: (e: Error) => void
  vi.mocked(fake().queue.add).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
  render(<QueueView />)
  fireEvent.click(screen.getByRole('button', { name: '+ New question' }))
  const box = screen.getByPlaceholderText('Type a question…')
  fireEvent.change(box, { target: { value: 'Q?' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(box).not.toBeDisabled()
  await act(async () => reject(new Error("offline")))
  await waitFor(() => expect(box).toHaveFocus())
  await userEvent.setup().keyboard('{Escape}')
  expect(screen.queryByTestId('new-question')).toBeNull()
})

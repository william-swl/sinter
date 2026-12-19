import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import type { SessionView } from '../../src/shared/workspace'
import { fake } from './fake-sinter'

const session = (over: Partial<SessionView> = {}): SessionView => ({
  id: 'sess_1',
  title: 'Q',
  conceptId: null,
  questionId: null,
  parentSessionId: null,
  createdAt: 't',
  summary: '',
  summaryFinal: false,
  busy: false,
  messages: [{ id: 'm_1', at: 't', role: 'assistant', text: '## Answer\n\nKiH pairs heavy chains.' }],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 },
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useLearning.setState({ drafts: {} })
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().session.send).mockResolvedValue({})
})

it('[R-CTX-10] the input is a multi-line box: Enter sends, Shift+Enter keeps the line break, composition does neither', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  const box = screen.getByRole('combobox') as HTMLTextAreaElement
  expect(box.tagName).toBe('TEXTAREA')
  await user.type(box, 'line one{Shift>}{Enter}{/Shift}line two')
  expect(box.value).toBe('line one\nline two')
  expect(fake().session.send).not.toHaveBeenCalled()
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  expect(fake().session.send).not.toHaveBeenCalled()
  await user.keyboard('{Enter}')
  expect(fake().session.send).toHaveBeenCalledWith('sess_1', 'line one\nline two')
  await waitFor(() => expect(box.value).toBe(''))
})

it('[R-CTX-10] a message that could not be sent comes back into the box with a notice, unless something new was typed meanwhile', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().session.send).mockRejectedValueOnce(new Error('offline'))
  render(<ChatView session={session()} />)
  const box = screen.getByRole('combobox') as HTMLTextAreaElement
  await user.type(box, 'Why is it unstable?{Enter}')
  await waitFor(() => expect(box.value).toBe('Why is it unstable?'))
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Could not send. Your text was put back.' })
})

it('[R-CTX-10] scrolling up stops following new text and offers a way back; sending or the button resumes', async () => {
  render(<ChatView session={session()} />)
  const scroller = screen.getByTestId('chat-view').querySelector('.overflow-y-auto') as HTMLDivElement
  Object.defineProperties(scroller, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 300, configurable: true }, scrollTop: { value: 100, configurable: true, writable: true } })
  expect(screen.queryByText('↓ Jump to latest')).not.toBeInTheDocument()
  fireEvent.scroll(scroller)
  const jump = await screen.findByText('↓ Jump to latest')
  scroller.scrollTo = vi.fn() as never
  fireEvent.click(jump)
  expect(screen.queryByText('↓ Jump to latest')).not.toBeInTheDocument()
  await waitFor(() => expect(scroller.scrollTo).toHaveBeenCalled())
  ;(scroller as { scrollTop: number }).scrollTop = 690
  fireEvent.scroll(scroller)
  expect(screen.queryByText('↓ Jump to latest')).not.toBeInTheDocument()
})

it('[R-CTX-10] a reply renders as Markdown and can be copied', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<ChatView session={session()} />)
  expect(screen.getByRole('heading', { name: 'Answer' })).toBeInTheDocument()
  await act(async () => void fireEvent.click(screen.getByTestId('copy-message')))
  expect(writeText).toHaveBeenCalledWith('## Answer\n\nKiH pairs heavy chains.')
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

it('[R-CTX-10] a box measured while its tab is hidden (height 0) is not collapsed to nothing', () => {
  render(<ChatView session={session()} />)
  const box = screen.getByRole('combobox') as HTMLTextAreaElement
  expect(box.style.height).not.toBe('0px')
})

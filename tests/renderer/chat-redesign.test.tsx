import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SessionView } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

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
  messages: [
    { id: 'm_u', role: 'user', text: 'First question', at: 't' },
    { id: 'm_a', role: 'assistant', text: 'Sample answer', at: 't', model: 'claude-x' }
  ],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 },
  ...over
})

beforeEach(async () => {
  Range.prototype.getBoundingClientRect = () => ({ left: 200, right: 300, top: 200, bottom: 220, width: 100, height: 20, x: 200, y: 200, toJSON: () => ({}) })
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ drafts: {}, streams: {} })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-CTX-13] the last reply can be regenerated, an earlier one cannot, and not while it is being written', async () => {
  const user = userEvent.setup()
  const many = session({ messages: [...session().messages, { id: 'm_u2', role: 'user', text: 'Second', at: 't' }, { id: 'm_a2', role: 'assistant', text: 'Later answer', at: 't' }] })
  const { rerender } = render(<ChatView session={many} />)
  const buttons = screen.getAllByRole('button', { name: 'Regenerate' })
  expect(buttons).toHaveLength(1)
  await user.click(buttons[0]!)
  expect(fake().session.rewind).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Confirm regenerate' }))
  expect(fake().session.rewind).toHaveBeenCalledWith('sess_1', 'm_a2')
  rerender(<ChatView session={{ ...many, busy: true }} />)
  expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
})

it('[R-CTX-13] your message can be copied, or edited and sent again from there; an empty edit cannot be sent', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  const box = screen.getByRole('textbox', { name: 'Edit your message' })
  expect(box).toHaveValue('First question')
  expect(screen.getByText(/replies after this message are dropped/)).toBeInTheDocument()
  await user.clear(box)
  expect(screen.getByRole('button', { name: 'Resend' })).toBeDisabled()
  await user.type(box, 'Better question')
  await user.click(screen.getByRole('button', { name: 'Resend' }))
  // There is an answer after this question, so the person confirms that it will go.
  expect(screen.getByTestId('resend-confirm')).toHaveTextContent('drops the 1 message')
  expect(fake().session.rewind).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Drop them and resend' }))
  expect(fake().session.rewind).toHaveBeenCalledWith('sess_1', 'm_u', 'Better question')
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit your message' })).not.toBeInTheDocument())
  // Escape leaves the editor without sending.
  vi.mocked(fake().session.rewind).mockClear()
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('textbox', { name: 'Edit your message' })).not.toBeInTheDocument()
  expect(fake().session.rewind).not.toHaveBeenCalled()
})

it('[R-CTX-13] a failed resend says so and keeps the editor', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().session.rewind).mockRejectedValueOnce(new Error('x'))
  render(<ChatView session={session()} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  await user.type(screen.getByRole('textbox', { name: 'Edit your message' }), '!')
  await user.click(screen.getByRole('button', { name: 'Resend' }))
  await user.click(screen.getByRole('button', { name: 'Drop them and resend' }))
  await waitFor(() => expect(useToasts.getState().toasts[0]?.title).toBe('Could not resend the message.'))
  expect(screen.getByRole('textbox', { name: 'Edit your message' })).toBeInTheDocument()
})

it('[R-CTX-08] while a reply streams the send button is Stop, and Escape in the box stops it; the streaming message already names the model', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session({ busy: true })} />)
  expect(screen.getByTestId('streaming')).toHaveTextContent('Sinter · claude-x')
  await user.type(screen.getByRole("combobox"), "/q ")
  expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled()
  await user.click(screen.getByRole('combobox', { name: /Ask|Message|Type/i }))
  await user.keyboard('{Escape}')
  expect(fake().session.cancel).toHaveBeenCalledWith('sess_1')
  expect(within(screen.getByTestId('streaming')).queryByRole('button')).not.toBeInTheDocument()
})

it('[R-CTX-10] "/" lists the commands; arrows choose and Tab fills one in; /claim shows its own pill', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  const box = screen.getByRole('combobox')
  await user.type(box, '/')
  const list = screen.getByRole('listbox', { name: 'Commands' })
  expect(within(list).getAllByRole('option')).toHaveLength(2)
  await user.keyboard('{ArrowDown}{Tab}')
  expect(box).toHaveValue('/claim ')
  expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument()
  expect(screen.getByText('Claim', { selector: 'span.bg-accent\\/25' })).toBeInTheDocument()
  await user.clear(box)
  await user.type(box, '/q')
  expect(within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option')).toHaveLength(1)
})

it('[R-CTX-10] the context bar names the overview in plain words and the parent summary opens in full, with a way to the parent', async () => {
  const user = userEvent.setup()
  const open = vi.fn()
  useLearning.setState({ openSession: open } as never)
  render(<ChatView session={session({ parentSessionId: 'sess_0', context: { indexChars: 0, parentSummary: 'final', parentPreview: 'The parent concluded that pairing needs two knobs.', routed: [], totalChars: 0 } })} />)
  expect(screen.getByText('Knowledge base overview')).toBeInTheDocument()
  expect(screen.queryByText('INDEX.md')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /Parent/ }))
  expect(screen.getByTestId('parent-summary')).toHaveTextContent('pairing needs two knobs')
  await user.click(screen.getByRole('button', { name: 'Open the parent conversation' }))
  expect(open).toHaveBeenCalledWith('sess_0')
})

it('[R-Q-01] the selection bar is one horizontal row — ask about it, queue, claim, copy — and "Ask about this" quotes the text into the box', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  window.getSelection()!.selectAllChildren(screen.getByText('Sample answer'))
  fireEvent.keyUp(document, { key: 'ArrowRight', shiftKey: true })
  const bar = await screen.findByRole('toolbar')
  expect(bar).not.toHaveClass("animate-modal")
  expect(bar.style.transform).toBe("")
  expect(parseFloat(bar.style.top)).toBeGreaterThanOrEqual(8)
  expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Ask about this'), expect.stringContaining('Queue selection'), expect.stringContaining('Draft claim'), expect.stringContaining('Copy')]))
  await user.click(within(bar).getByRole('button', { name: /Ask about this/ }))
  expect(screen.getByRole('combobox')).toHaveValue('> Sample answer\n\n')
  await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument())
  act(() => void window.getSelection()!.removeAllRanges())
})

it('[R-CTX-15] Esc anywhere in a conversation stops a reply once; a second press while stopping does nothing; the slash list closes on Esc and returns with new text', async () => {
  const user = userEvent.setup()
  let done!: () => void
  vi.mocked(fake().session.cancel).mockImplementation(() => new Promise<void>((r) => (done = r)) as never)
  const { rerender } = render(<ChatView session={session({ busy: true })} />)
  fireEvent.keyDown(screen.getByTestId('streaming'), { key: 'Escape' })
  fireEvent.keyDown(screen.getByTestId('streaming'), { key: 'Escape' })
  expect(fake().session.cancel).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled()
  await act(async () => done())
  expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
  rerender(<ChatView session={session()} />)
  const box = screen.getByRole('combobox')
  await user.type(box, '/c')
  expect(screen.getByRole('listbox', { name: 'Commands' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument()
  await user.type(box, 'l')
  expect(screen.getByRole('listbox', { name: 'Commands' })).toBeInTheDocument()
})

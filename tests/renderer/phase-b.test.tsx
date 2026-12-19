import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { BrowserTab } from '../../src/renderer/browser/BrowserTab'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { NoSession } from '../../src/renderer/chat/NoSession'
import { SourcePicker } from '../../src/renderer/chat/SourcePicker'
import { setLanguage } from '../../src/renderer/i18n'
import { Stepper } from '../../src/renderer/source/SourceView'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { SessionView, SourceOutline } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

const session = (over: Partial<SessionView> = {}): SessionView => ({
  id: 'sess_1', title: 'Q', conceptId: null, questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false,
  messages: [
    { id: 'm_u', role: 'user', text: 'First question', at: 't' },
    { id: 'm_a', role: 'assistant', text: 'Sample answer', at: 't', model: 'claude-x' }
  ],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 },
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ drafts: {}, streams: {} })
  useWorkspace.setState({ view: sampleView() })
  vi.mocked(fake().browser).mockResolvedValue('')
})

it('[R-BRW-04] a shortcut from the page is sent like a real key press: it bubbles, and Shift makes the letter a capital', () => {
  render(<BrowserTab root="/ws" id="web_1" rename={() => {}} />)
  const seen: KeyboardEvent[] = []
  const on = (e: KeyboardEvent) => seen.push(e)
  window.addEventListener('keydown', on)
  act(() => fake().emit('browser:update', { id: 'web_1', shortcut: 'shift+f' }))
  act(() => fake().emit('browser:update', { id: 'web_1', shortcut: 'k' }))
  window.removeEventListener('keydown', on)
  expect(seen.map((e) => e.key)).toEqual(['F', 'k'])
  expect(seen.every((e) => e.bubbles && e.cancelable)).toBe(true)
})

it('[R-BRW-04] a blocked address keeps what was typed and "Edit address" puts the cursor back in the box', async () => {
  render(<BrowserTab root="/ws" id="web_1" rename={() => {}} />)
  fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'file:///etc' } })
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'file:///etc', state: 'blocked' }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit address' }))
  await waitFor(() => expect(screen.getByLabelText('Address')).toHaveFocus())
  expect(screen.getByLabelText('Address')).toHaveValue('file:///etc')
})

const outline = (n: number): SourceOutline => ({
  source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }],
  chunks: Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}_chunk1`, sectionId: 's1', page: i + 1 }))
})

it('[R-ING-26] the contents list: a click elsewhere keeps the focus there, Esc gives it back; a long list opens on its filter, says when nothing matches, and Enter takes the first match', async () => {
  const user = userEvent.setup()
  const go = vi.fn()
  render(<><button>elsewhere</button><Stepper outline={outline(20)} chunkId="p1_chunk1" go={go} /></>)
  const trigger = screen.getByTestId('source-position')
  await user.click(trigger)
  const filter = screen.getByRole('textbox', { name: 'Filter…' })
  expect(filter).toHaveFocus()
  await user.type(filter, 'zzz')
  expect(screen.getByTestId('source-nomatch')).toBeInTheDocument()
  await user.clear(filter)
  await user.type(filter, 'p7')
  await user.keyboard('{Enter}')
  expect(go).toHaveBeenCalledWith('p7_chunk1')
  await user.click(trigger)
  const other = screen.getByRole('button', { name: 'elsewhere' })
  await user.click(other)
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(other).toHaveFocus()
  await user.click(trigger)
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})

it('[R-CTX-13] the "regenerate?" question closes on a click elsewhere and on Esc, and that Esc does not also stop the reply', async () => {
  const user = userEvent.setup()
  render(<><button>elsewhere</button><ChatView session={session()} /></>)
  await user.click(screen.getByRole('button', { name: 'Regenerate' }))
  expect(screen.getByRole('alert')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'elsewhere' }))
  expect(screen.queryByText(/Regenerate\?|regenerate/i, { selector: '[role=alert]' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Regenerate' }))
  await user.keyboard('{Escape}')
  expect(fake().session.rewind).not.toHaveBeenCalled()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('[R-CTX-13] an edited message is not sent again while a reply is being written', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<ChatView session={session()} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  rerender(<ChatView session={session({ busy: true })} />)
  const box = screen.getByRole('textbox', { name: 'Edit your message' })
  expect(screen.getByRole('button', { name: 'Resend' })).toBeDisabled()
  await user.type(box, '{Enter}')
  expect(fake().session.rewind).not.toHaveBeenCalled()
})

it('[R-CTX-11] two hits in the same passage open their previews one at a time', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockResolvedValue(outline(1) as never)
  vi.mocked(fake().source.read).mockResolvedValue({ text: 'passage text' } as never)
  const hit = (at: number) => ({ kind: 'raw', id: 'x', title: 'b.pdf', before: 'a ', match: 'm', after: ' z', at, source: 'raw/b.pdf', chunkId: 'p7_chunk2', page: 7 })
  vi.mocked(fake().workspace.search).mockResolvedValue([hit(1), hit(40)] as never)
  render(<SourcePicker attached={[]} onApply={() => {}} onClose={() => {}} />)
  await user.click(await screen.findByRole('button', { name: 'All sources' }))
  await user.type(screen.getByRole('textbox', { name: 'Filter…' }), 'plasmon')
  const hits = await screen.findAllByTestId('picker-hit', undefined, { timeout: 3000 })
  expect(hits).toHaveLength(2)
  await user.click(within(hits[0]!).getByRole('button', { name: /Preview/ }))
  expect(within(hits[0]!).getByTestId('passage-preview')).toBeInTheDocument()
  expect(within(hits[1]!).queryByTestId('passage-preview')).toBeNull()
})

it('[R-DESK-19] a first question that was queued but did not open is reworded, not queued twice, and says where it is', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().settings.get).mockResolvedValue({ providers: [{ id: 'p' }], routing: { chat_primary: 'p' } } as never)
  const open = vi.fn()
  vi.mocked(fake().queue.add).mockResolvedValue({ id: 'q_1' } as never)
  vi.mocked(fake().queue.reword).mockResolvedValue({ id: 'q_1' } as never)
  vi.mocked(fake().queue.explore).mockRejectedValue(new Error('x'))
  render(<NoSession onOpenQueue={open} />)
  const box = await screen.findByRole('textbox', { name: /Ask/ })
  await user.type(box, 'first try{Enter}')
  await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.detail).toContain('saved in the queue'))
  await user.type(box, ' again{Enter}')
  await waitFor(() => expect(fake().queue.reword).toHaveBeenCalledWith('q_1', 'first try again'))
  expect(fake().queue.add).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('textbox', { name: /Ask/ }).closest('form')).toHaveClass('items-end')
})

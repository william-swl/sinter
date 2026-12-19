import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { NoSession } from '../../src/renderer/chat/NoSession'
import { RichText, markCitations, splitBlocks } from '../../src/renderer/chat/RichText'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

const session = (over: Record<string, unknown> = {}) =>
  ({
    id: 'sess_1', title: 'Q', conceptId: null, questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false,
    messages: [
      { id: 'm_u', at: 't', role: 'user', text: 'First question' },
      { id: 'm_a', at: 't', role: 'assistant', text: 'Answer' }
    ],
    context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 },
    ...over
  }) as never

beforeEach(async () => {
  await setLanguage('en')
  useLearning.setState({ drafts: {} })
  useToasts.setState({ toasts: [] })
})

it('[R-CTX-10] citations inside a four-backtick block or an indented list block are code, and a one-line triple-backtick span is inline code', () => {
  expect(markCitations('````md\n```\n[^a.pdf#c1]\n```\n[^b.pdf#c2]\n````\n[^c.pdf#c3]').anchors).toEqual(['[^c.pdf#c3]'])
  expect(markCitations('- item\n\n    ```js\n    [^a.pdf#c1]\n    ```\n\n[^b.pdf#c2]').anchors).toEqual(['[^b.pdf#c2]'])
  expect(markCitations('see ```[^a.pdf#c1]``` and [^b.pdf#c2]').anchors).toEqual(['[^b.pdf#c2]'])
})

it('[R-CTX-10] a fence inside a list closes on a line indented as deep as the one that opened it, so the block after it is separate', () => {
  const text = '1. step\n\n    ```js\n    a\n\n    b\n    ```\n\nafter'
  expect(splitBlocks(text).at(-1)!.trim()).toBe('after')
})

it('[R-CTX-10] the copied label of a code block is announced politely and goes away on its own, but not after the block is gone', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
    const { unmount } = render(<RichText text={'```py\nx = 1\n```'} />)
    const button = screen.getByTestId('copy-code')
    await act(async () => button.click())
    expect(button.querySelector('[aria-live="polite"]')).toHaveTextContent('Copied')
    act(() => void vi.advanceTimersByTime(1600))
    expect(button.querySelector('[aria-live="polite"]')).toHaveTextContent('Copy')
    await act(async () => button.click())
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    unmount()
    act(() => void vi.advanceTimersByTime(2000))
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  } finally {
    vi.useRealTimers()
  }
})

it('[R-CTX-08] the "regenerate?" question goes away when a reply starts running', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<ChatView session={session()} />)
  await user.click(screen.getByRole('button', { name: 'Regenerate' }))
  expect(screen.getByRole('button', { name: 'Confirm regenerate' })).toBeInTheDocument()
  rerender(<ChatView session={session({ busy: true })} />)
  rerender(<ChatView session={session({ busy: false })} />)
  expect(screen.queryByRole('button', { name: 'Confirm regenerate' })).not.toBeInTheDocument()
})

it('[R-CTX-13] a failed resend shows its note in the editor, does not grab the focus', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().session.rewind).mockRejectedValueOnce(new Error('x'))
  render(<ChatView session={session({ messages: [{ id: 'm_u', at: 't', role: 'user', text: 'First question' }] })} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  await user.type(screen.getByRole('textbox', { name: 'Edit your message' }), '!')
  await user.click(screen.getByRole('button', { name: 'Resend' }))
  const box = await screen.findByRole('textbox', { name: 'Edit your message' })
  expect(screen.getByRole('alert')).toHaveTextContent('Could not resend the message.')
  expect(box).not.toHaveFocus()
})

it('[R-CTX-10] the routed-sources list takes the focus when it opens and gives it back to its button on Escape', async () => {
  const user = userEvent.setup()
  const routed = [{ anchor: '[^raw/a.md#c1]', source: 'raw/a.md', chunkId: 'c1', page: null, title: 'Intro', chars: 10 }]
  render(<ChatView session={session({ context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed, totalChars: 10 } })} />)
  const chip = screen.getByTestId('routed-chip')
  await user.click(chip)
  expect(screen.getByRole('button', { name: /Intro/ })).toHaveFocus()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(chip).toHaveFocus())
  expect(screen.queryByTestId('routed-list')).not.toBeInTheDocument()
})

it('[R-CTX-15] the slash list is a combobox: the box says it is expanded and names the highlighted command', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  const box = screen.getByRole('combobox')
  expect(box).toHaveAttribute('aria-expanded', 'false')
  await user.type(box, '/')
  expect(box).toHaveAttribute('aria-expanded', 'true')
  const list = screen.getByRole('listbox')
  expect(box).toHaveAttribute('aria-controls', list.id)
  expect(document.getElementById(box.getAttribute('aria-activedescendant')!)).toHaveAttribute('role', 'option')
  await user.keyboard('{ArrowDown}')
  expect(document.getElementById(box.getAttribute('aria-activedescendant')!)).toHaveAttribute('aria-selected', 'true')
})

it('[R-DESK-19] importing from the welcome screen reports what was added and what failed', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [] }) as never })
  vi.mocked(fake().ingest.pick).mockResolvedValueOnce({ added: [], failed: [{ path: '/x/a.pdf', reason: 'boom' }] } as never)
  render(<NoSession onOpenQueue={() => {}} />)
  await user.click(await screen.findByRole('button', { name: /Ingest/ }))
  await waitFor(() => expect(useToasts.getState().toasts.length).toBeGreaterThan(0))
})

it('[R-CTX-08] Escape on the editor\'s own buttons leaves the running reply alone', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<ChatView session={session({ messages: [{ id: 'm_u', at: 't', role: 'user', text: 'First question' }] })} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  rerender(<ChatView session={session({ busy: true, messages: [{ id: 'm_u', at: 't', role: 'user', text: 'First question' }] })} />)
  screen.getByRole('button', { name: 'Cancel' }).focus()
  await user.keyboard('{Escape}')
  expect(fake().session.cancel).not.toHaveBeenCalled()
})

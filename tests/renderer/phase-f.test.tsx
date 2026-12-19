import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { NoSession } from '../../src/renderer/chat/NoSession'
import { ConceptEditor, DraftPrompt } from '../../src/renderer/editor/ConceptEditor'
import { guard, useDrafts } from '../../src/renderer/editor/drafts'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { Modal } from '../../src/renderer/ui/Modal'
import type { Note } from '../../src/shared/desktop'
import type { SessionView } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

const disk: Note = { id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: [], body: 'Body', hash: 'h1' }
const session: SessionView = {
  id: 'sess_1', title: 'Why?', conceptId: 'c_02', questionId: 'q_1', parentSessionId: null, createdAt: '2026-12-12', summary: '', summaryFinal: false, busy: false,
  messages: [
    { id: 'm_u', at: '2026-12-12', role: 'user', text: 'Question' },
    { id: 'm_a', at: '2026-12-12', role: 'assistant', text: 'Sample answer' }
  ],
  context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
}

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
  useDrafts.setState({ notes: {}, claims: {}, confirm: undefined, focus: undefined })
  useLearning.setState({ target: null, active: null })
  vi.mocked(fake().note).mockResolvedValue(disk)
  vi.mocked(fake().change).mockResolvedValue('ok')
  vi.mocked(fake().source.citations).mockResolvedValue([])
})

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  return <MarkdownEditor value={value} onChange={setValue} />
}

it('[R-DESK-26] scrolling a long text measures nothing while no completion list is open', async () => {
  render(<Harness initial={'line\n'.repeat(200)} />)
  const box = screen.getByLabelText('Markdown')
  const spy = vi.spyOn(window, 'getComputedStyle')
  fireEvent.scroll(box)
  await new Promise((r) => requestAnimationFrame(() => r(null)))
  expect(spy).not.toHaveBeenCalled()
  spy.mockRestore()
})

it('[R-DESK-26] bold on `**one** and **two**` does not merge the two spans by stripping their outer markers', () => {
  render(<Harness initial="**one** and **two**" />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  box.setSelectionRange(0, box.value.length)
  fireEvent.keyDown(box, { key: 'b', metaKey: true })
  expect(box.value).not.toBe('one** and **two')
  expect(box.value).toContain('**one**')
  expect(box.value).toContain('**two**')
})

it('[R-DESK-07] Enter on a missing title goes to that draft, and the prompt says how many were saved before it stopped', async () => {
  const user = userEvent.setup()
  useDrafts.setState({ notes: { c_02: { ...disk, body: 'edited' }, c_03: { ...disk, id: 'c_03', title: '  ', body: 'nameless' } } })
  render(<><DraftPrompt /><ConceptEditor id="c_03" /></>)
  vi.mocked(fake().note).mockResolvedValue({ ...disk, id: 'c_03', title: 'Old' })
  void guard()
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/1 of 2 were saved/)).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveFocus())
  expect(fake().change).toHaveBeenCalledTimes(1)
})

it('[R-DESK-06] a concept that could not be read offers a retry that reads it again', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().note).mockRejectedValueOnce(new Error('gone'))
  render(<ConceptEditor id="c_02" />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Operation failed')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Chain pairing')).toBeInTheDocument()
})

it('[R-CTX-13] a dialog opened over the chat gets the Esc before the "regenerate?" question does', async () => {
  const user = userEvent.setup()
  const close = vi.fn()
  render(<><ChatView session={session} /><Modal title="Over" onClose={close}><p>x</p></Modal></>)
  await user.click(screen.getByRole('button', { name: 'Regenerate' }))
  expect(screen.getByRole('button', { name: 'Confirm regenerate' })).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Confirm regenerate' })).toBeInTheDocument()
})

it('[R-CTX-13] cancelling an edit of your message gives the focus back to its Edit button', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session} />)
  await user.click(screen.getByRole('button', { name: 'Edit & resend' }))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit & resend' })).toHaveFocus())
})

it('[R-DESK-19] a queued first question that was deleted meanwhile is queued again instead of getting stuck', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().settings.get).mockResolvedValue({ providers: [{ id: 'p' }], routing: { chat_primary: 'p' } } as never)
  vi.mocked(fake().queue.add).mockResolvedValueOnce({ id: 'q_1' } as never).mockResolvedValueOnce({ id: 'q_2' } as never)
  vi.mocked(fake().queue.reword).mockRejectedValue(new Error('Unknown question: q_1'))
  vi.mocked(fake().queue.explore).mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined as never)
  render(<NoSession onOpenQueue={() => {}} />)
  const box = await screen.findByRole('textbox', { name: /Ask/ })
  await user.type(box, 'first{Enter}')
  await waitFor(() => expect(useToasts.getState().toasts.length).toBe(1))
  await user.type(box, ' more{Enter}')
  await waitFor(() => expect(fake().queue.explore).toHaveBeenCalledWith('q_2'))
  expect(fake().queue.add).toHaveBeenCalledTimes(2)
})

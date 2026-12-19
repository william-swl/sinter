import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { GlobalDrop } from '../../src/renderer/shell/GlobalDrop'
import { middleEllipsis } from '../../src/renderer/shell/StatusBar'
import { usePaneShortcuts } from '../../src/renderer/shell/layout'
import { RawRow } from '../../src/renderer/shell/RawRow'
import { problemAction } from '../../src/renderer/workspace/problems'
import { Combobox } from '../../src/renderer/ui/Combobox'
import { Modal } from '../../src/renderer/ui/Modal'
import { TagInput } from '../../src/renderer/ui/TagInput'
import { baseName } from '../../src/renderer/ui/path'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { fake } from './fake-sinter'
import { FileText } from 'lucide-react'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
})

const drag = (type: 'dragenter' | 'dragleave' | 'drop', init: Record<string, unknown> = {}) => {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & Record<string, unknown>
  e.dataTransfer = { types: ['Files'], files: [new File(['x'], 'a.md')] }
  Object.assign(e, init)
  act(() => void window.dispatchEvent(e))
}

it('[R-DESK-10] the drop veil clears when the drag leaves the window, ends, loses focus or is cancelled, and never shows over a dialog', () => {
  render(<GlobalDrop />)
  drag('dragenter')
  expect(screen.getByTestId('drop-overlay')).toBeInTheDocument()
  drag('dragleave', { relatedTarget: null })
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  drag('dragenter')
  act(() => void window.dispatchEvent(new Event('blur')))
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  drag('dragenter')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  drag('dragenter')
  act(() => void window.dispatchEvent(new Event('dragend')))
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  render(<Modal title="Dialog" onClose={() => {}}><p>body</p></Modal>)
  drag('dragenter')
  expect(screen.queryByTestId('drop-overlay')).toBeNull()
  drag('drop')
  expect(fake().ingest.importFiles).not.toHaveBeenCalled()
})

it('[R-DESK-11] a repeated toast carries the new action, not the old one; a dropped calm notice returns no id', () => {
  const run = vi.fn()
  toast({ tone: 'warn', title: 'Again', action: { label: 'Retry', run: () => {} } })
  toast({ tone: 'warn', title: 'Again' })
  expect(useToasts.getState().toasts[0]!.action).toBeUndefined()
  toast({ tone: 'warn', title: 'Again', action: { label: 'Open', run } })
  expect(useToasts.getState().toasts[0]!.action?.label).toBe('Open')
  useToasts.setState({ toasts: [] })
  for (let i = 0; i < 4; i++) toast({ tone: 'error', title: `e${i}` })
  expect(toast({ tone: 'success', title: 'calm' })).toBe(0)
})

it('[R-DESK-08] Esc in a combobox or tag box inside a dialog closes only the control; the list ignores a scrollbar press', async () => {
  const user = userEvent.setup()
  const close = vi.fn()
  render(
    <Modal title="Dialog" onClose={close}>
      <Combobox label="Related" placeholder="x" options={[{ value: 'a', label: 'Alpha' }]} value={[]} onChange={() => {}} />
      <TagInput label="Tags" value={[]} onChange={() => {}} />
    </Modal>
  )
  await user.click(screen.getByRole('combobox', { name: 'Related' }))
  const list = await screen.findByRole('listbox')
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  list.dispatchEvent(down)
  expect(down.defaultPrevented).toBe(true)
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(close).not.toHaveBeenCalled()
  await user.click(screen.getByRole('textbox', { name: 'Tags' }))
  await user.keyboard('abc{Escape}')
  expect(close).not.toHaveBeenCalled()
  await user.keyboard('{Escape}')
  expect(close).toHaveBeenCalledTimes(1)
})

it('[R-DESK-08] a tag that could not be removed says so', async () => {
  const user = userEvent.setup()
  render(<TagInput label="Tags" value={['one']} onChange={async () => false} />)
  await user.click(screen.getByRole('button', { name: /one/ }))
  await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.detail === 'one')).toBe(true))
})

it('[R-DESK-12] a failure that retrying cannot fix offers no retry; an open circuit leads to settings', () => {
  const t = ((k: string) => k) as never
  expect(problemAction(t, { kind: 'unsupported', ext: '.xyz' }, () => {})).toBeUndefined()
  expect(problemAction(t, { kind: 'cancelled' }, () => {})).toBeUndefined()
  expect(problemAction(t, { kind: 'circuit_open' }, () => {})?.label).toBe('providers.openSettings')
  expect(problemAction(t, { kind: 'unreadable', message: 'x' }, () => {})).toBeUndefined()
  expect(problemAction(t, { kind: 'invalid_output', message: 'x' }, () => {})?.label).toBe('chat.retry')
})

it('[R-DESK-12] Windows paths are shortened and named by their own separator', () => {
  const win = 'C:\\Users\\me\\research\\papers\\2026\\deep-project-folder-with-a-long-name'
  const short = middleEllipsis(win, 30)
  expect(short).toContain('\\…\\')
  expect(short.length).toBeLessThan(win.length)
  expect(baseName('C:\\a\\b\\paper.pdf')).toBe('paper.pdf')
  expect(baseName('raw/paper.pdf')).toBe('paper.pdf')
})

it('[R-DESK-13] ⌘⇧B folds the right pane even from a text box, while ⌘B there stays bold', () => {
  const left = vi.fn()
  const right = vi.fn()
  const { unmount } = renderHook(() => usePaneShortcuts(() => {}, left, right))
  const box = document.createElement('textarea')
  document.body.append(box)
  fireEvent.keyDown(box, { key: 'b', metaKey: true })
  expect(left).not.toHaveBeenCalled()
  fireEvent.keyDown(box, { key: 'B', metaKey: true, shiftKey: true })
  expect(right).toHaveBeenCalledTimes(1)
  box.remove()
  unmount()
})

it('[R-ING-24] a row being canceled keeps its progress bars and names the file on the cancel button', () => {
  const file = { file: 'raw/a.md', name: 'a.md', indexed: false } as never
  const { rerender } = render(<RawRow file={file} Icon={FileText} status={{ file: 'raw/a.md', state: 'summarizing' }} />)
  expect(screen.getByRole('button', { name: 'Cancel · a.md' })).toBeInTheDocument()
  const bars = () => document.querySelectorAll('.h-\\[3px\\]').length
  const before = bars()
  rerender(<RawRow file={file} Icon={FileText} status={{ file: 'raw/a.md', state: 'canceling' }} />)
  expect(bars()).toBe(before)
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { BrowserTab } from '../../src/renderer/browser/BrowserTab'
import { Toasts } from '../../src/renderer/shell/Toasts'
import { Combobox } from '../../src/renderer/ui/Combobox'
import { Modal } from '../../src/renderer/ui/Modal'
import { Switch } from '../../src/renderer/ui/Switch'
import { TagInput } from '../../src/renderer/ui/TagInput'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { act } from '@testing-library/react'
import { fake } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
})

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' }
]

it('[R-DESK-29] the Combobox list is walked with ↑ ↓ Home End, Enter toggles the one in focus, and a disabled box does nothing', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { rerender } = render(<Combobox label="Pick" options={options} value={[]} onChange={onChange} />)
  const input = screen.getByRole('combobox', { name: 'Pick' })
  await user.click(input)
  expect(input).toHaveAttribute('aria-activedescendant', expect.stringMatching(/-0$/))
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(input.getAttribute('aria-activedescendant')).toMatch(/-2$/)
  await user.keyboard('{ArrowDown}')
  expect(input.getAttribute('aria-activedescendant')).toMatch(/-0$/)
  await user.keyboard('{End}')
  expect(input.getAttribute('aria-activedescendant')).toMatch(/-2$/)
  await user.keyboard('{Home}{ArrowDown}{Enter}')
  expect(onChange).toHaveBeenLastCalledWith(['b'])
  onChange.mockClear()
  rerender(<Combobox label="Pick" options={options} value={['a']} onChange={onChange} disabled />)
  const off = screen.getByRole('combobox', { name: 'Pick' })
  expect(off).toBeDisabled()
  fireEvent.click(off.closest('.l-input')!)
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Alpha' }))
  expect(onChange).not.toHaveBeenCalled()
})

it('[R-DESK-29] pasting several tags with Chinese or English commas adds each once; a repeat in another case lights the existing tag instead', async () => {
  const user = userEvent.setup()
  function Demo() {
    const [v, setV] = useState(['Biology'])
    return <TagInput label="Domains" value={v} onChange={setV} />
  }
  render(<Demo />)
  const input = screen.getByRole('textbox', { name: 'Domains' })
  await user.click(input)
  await user.paste('chem，physics,cs')
  await user.keyboard('{Enter}')
  expect(screen.getAllByText(/^(Biology|chem|physics|cs)$/).map((n) => n.textContent)).toEqual(['Biology×', 'chem×', 'physics×', 'cs×'])
  await user.type(input, 'biology{Enter}')
  expect(screen.getAllByText(/biology/i)).toHaveLength(1)
  expect(document.querySelector('[data-flash]')).toHaveTextContent('Biology')
  // Clicking the frame puts the cursor in the box.
  input.blur()
  fireEvent.click(input.closest('.l-input')!)
  expect(input).toHaveFocus()
})

it('[R-DESK-29] a disabled Switch is dimmed and cannot be flipped; a dialog says it is modal and keeps its header while the body scrolls; toasts sit above it', async () => {
  const onChange = vi.fn()
  render(
    <>
      <Switch checked label="Auto" disabled onChange={onChange} />
      <Modal title="Heading" onClose={() => {}}>
        <p>Body</p>
      </Modal>
      <Toasts />
    </>
  )
  const sw = screen.getByRole('switch', { name: 'Auto' })
  expect(sw).toBeDisabled()
  expect(sw.closest('label')).toHaveClass('opacity-45')
  const dialog = screen.getByRole('dialog', { name: 'Heading' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(dialog).toHaveClass('flex-col', 'overflow-hidden')
  expect(within(dialog).getByText('Body').parentElement).toHaveClass('overflow-y-auto')
  act(() => void toast({ tone: 'error', title: 'Failed' }))
  expect(screen.getByRole('alert').parentElement).toHaveClass('z-[70]')
})

it('[R-BRW-06] retrying a page that never loaded goes to the address that was asked for, not a blank one', async () => {
  const mount = () => render(<BrowserTab root="/w" id="web_1" rename={() => {}} />)
  mount()
  const box = screen.getByLabelText('Address')
  fireEvent.change(box, { target: { value: 'nas:8080' } })
  fireEvent.submit(box.closest('form')!)
  act(() => fake().emit('browser:update', { id: 'web_1', state: 'failed' }))
  vi.mocked(fake().browser).mockClear()
  fireEvent.click(within(screen.getByTestId('browser-error')).getByRole('button', { name: 'Retry' }))
  expect(fake().browser).toHaveBeenCalledWith(expect.objectContaining({ op: 'go', url: 'http://nas:8080' }))
  fireEvent.click(within(screen.getByTestId('browser-error')).getByRole('button', { name: 'Open in the system browser' }))
  expect(fake().browser).toHaveBeenCalledWith(expect.objectContaining({ op: 'external', url: 'http://nas:8080' }))
})

it('[R-DESK-08] nested dialog returns focus and links keep Enter', () => {
  const confirm = vi.fn()
  const outer = <Modal title="outer" onClose={vi.fn()} onConfirm={confirm}><a href="#here">Here</a></Modal>
  const { rerender } = render(<>{outer}</>)
  const link = screen.getByRole('link')
  link.focus()
  fireEvent.keyDown(link, { key: 'Enter' })
  rerender(<>{outer}<Modal title="inner" onClose={vi.fn()}><input autoFocus /></Modal></>)
  rerender(<>{outer}</>)
  expect(link).toHaveFocus()
  expect(confirm).not.toHaveBeenCalled()
})

it('[R-DESK-08] composition and refused tag saves preserve the input', async () => {
  const save = vi.fn(async () => false)
  render(<TagInput label="Tags" value={[]} onChange={save} />)
  const box = screen.getByLabelText('Tags')
  fireEvent.compositionStart(box)
  fireEvent.change(box, { target: { value: '测试，' } })
  expect(save).not.toHaveBeenCalled()
  // The comma typed during composition is split as soon as the composition ends; a refused save puts the text back.
  await act(async () => { fireEvent.compositionEnd(box) })
  expect(save).toHaveBeenCalledWith(['测试'])
  expect(box).toHaveValue('测试，')
  await act(async () => { fireEvent.change(box, { target: { value: '测试，abc' } }) })
  expect(box).toHaveValue('测试，abc')
})

it('[R-DESK-29] combobox escapes clipping and closes on Tab', async () => {
  const user = userEvent.setup()
  const { container } = render(<Combobox label="Pick" options={[]} value={[]} onChange={vi.fn()} />)
  await user.click(screen.getByLabelText('Pick'))
  expect(container.contains(screen.getByRole('listbox'))).toBe(false)
  await user.tab()
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('[R-DESK-29] clicking an option clears the typed word, and a click on the box puts the caret in the field', async () => {
  const user = userEvent.setup()
  function Demo() {
    const [v, setV] = useState<string[]>([])
    return <Combobox label="Pick" options={options} value={v} onChange={setV} />
  }
  render(<Demo />)
  const input = screen.getByRole('combobox', { name: 'Pick' })
  fireEvent.click(input.closest('.l-input')!)
  expect(input).toHaveFocus()
  await user.type(input, 'alp')
  await user.click(await screen.findByRole('button', { name: /Alpha/ }))
  expect(input).toHaveValue('')
})

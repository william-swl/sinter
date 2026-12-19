import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { useCitations } from '../../src/renderer/editor/shared'
import { setLanguage } from '../../src/renderer/i18n'
import { LedgerView } from '../../src/renderer/source/LedgerView'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { menuProps } from '../../src/renderer/ui/menu'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
})

function Menu({ onClose }: { onClose: () => void }) {
  return (
    <span>
      <button type="button" aria-haspopup="menu">
        More
      </button>
      <div role="menu" {...menuProps(onClose)}>
        <button role="menuitem">One</button>
        <button role="menuitem">Two</button>
        <button role="menuitem">Three</button>
      </div>
    </span>
  )
}

it('[R-DESK-14] a popup menu takes the focus on its first entry, moves with the arrow keys, and Escape closes it and returns the focus to its button', async () => {
  const user = userEvent.setup()
  const close = vi.fn()
  render(<Menu onClose={close} />)
  expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Two' })).toHaveFocus()
  await user.keyboard('{End}')
  expect(screen.getByRole('menuitem', { name: 'Three' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(screen.getByRole('menuitem', { name: 'Three' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(close).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'More' })).toHaveFocus()
})

it('[R-SRC-01] the delete question in a ledger row opens on Cancel, Escape backs out of it to the delete button, and a duplicate warning is tied to its box', async () => {
  const user = userEvent.setup()
  const entry = (match: string) => ({ match, tier: 'primary', domains: [] }) as never
  vi.mocked(fake().sources.ledger).mockResolvedValue({ entries: [entry('a.org'), entry('a.org')], problem: null, path: 'p' })
  render(<LedgerView />)
  const rows = await screen.findAllByTestId('ledger-row')
  const warning = rows[0]!.querySelector('[data-testid="ledger-duplicate"]')!
  expect(rows[0]!.querySelector('input')).toHaveAttribute('aria-describedby', warning.id)
  await user.click(rows[0]!.querySelector('button')!)
  expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByText(/Delete this entry/i)).not.toBeInTheDocument()
  await waitFor(() => expect(rows[0]!.querySelector('button')).toHaveFocus())
})

it('[R-SRC-01] Enter followed by the blur it causes saves a changed match once', async () => {
  const user = userEvent.setup()
  const entry = { match: 'a.org', tier: 'primary', domains: [] } as never
  vi.mocked(fake().sources.ledger).mockResolvedValue({ entries: [entry], problem: null, path: 'p' })
  let release!: () => void
  vi.mocked(fake().sources.saveLedger).mockImplementation(() => new Promise((r) => (release = () => r(undefined as never))))
  render(<LedgerView />)
  const box = await screen.findByLabelText(/Identity match · a.org/)
  await user.clear(box)
  await user.type(box, 'b.org{Enter}')
  await user.tab()
  expect(fake().sources.saveLedger).toHaveBeenCalledTimes(1)
  await act(async () => release())
})

it('[R-DESK-26] italics around a selection that is inside bold go around it, and the completion box is a combobox whose options are the rows themselves', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf', indexed: true }] }) })
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
  function H() {
    const [v, setV] = useState('**bold**')
    return <MarkdownEditor value={v} onChange={setV} />
  }
  render(<H />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  expect(box).toHaveAttribute('role', 'combobox')
  expect(box).toHaveAttribute('aria-expanded', 'false')
  await user.click(box)
  box.setSelectionRange(2, 6)
  await user.keyboard('{Meta>}i{/Meta}')
  expect(box.value).toBe('***bold***')
})

it('[R-DESK-26] the citation check waits until typing pauses, and nothing from an earlier text shows with the preview closed', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    vi.mocked(fake().source.citations).mockResolvedValue([{ raw: '[^a#c]', source: 'a', chunkId: 'c', status: 'valid', page: null } as never])
    function H({ text, on }: { text: string; on: boolean }) {
      return <span data-testid="n">{useCitations(text, on).length}</span>
    }
    const { rerender } = render(<H text="a" on />)
    rerender(<H text="ab" on />)
    rerender(<H text="abc" on />)
    expect(fake().source.citations).not.toHaveBeenCalled()
    await act(async () => void vi.advanceTimersByTime(200))
    expect(fake().source.citations).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('n')).toHaveTextContent('1')
    rerender(<H text="abc" on={false} />)
    expect(screen.getByTestId('n')).toHaveTextContent('0')
  } finally {
    vi.useRealTimers()
  }
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConceptEditor } from '../../src/renderer/editor/ConceptEditor'
import { RelatedRaw } from '../../src/renderer/editor/shared'
import { useDrafts } from '../../src/renderer/editor/drafts'
import { setLanguage } from '../../src/renderer/i18n'
import { sourceTabId } from '../../src/renderer/source/tab'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { Note } from '../../src/shared/desktop'
import { fake, sampleView } from './fake-sinter'

const disk: Note = { id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: ['raw/paper_2025.pdf'], body: '## Pairing\n\nKiH fixes heavy chains [^raw/paper_2025.pdf#p3_chunk2].', hash: 'h1' }

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView() })
  useDrafts.setState({ notes: {} })
  useLearning.setState({ target: null })
  vi.mocked(fake().note).mockResolvedValue(disk)
  vi.mocked(fake().change).mockResolvedValue('ok')
  vi.mocked(fake().source.citations).mockResolvedValue([{ raw: '[^raw/paper_2025.pdf#p3_chunk2]', source: 'raw/paper_2025.pdf', chunkId: 'p3_chunk2', page: 3, status: 'valid' }])
})

it('[R-DESK-06] a concept opens for reading, with its citations clickable, and switches to the editor and back', async () => {
  const user = userEvent.setup()
  render(<ConceptEditor id="c_02" />)
  expect(await screen.findByRole('heading', { name: 'Chain pairing' })).toBeInTheDocument()
  expect(screen.getByTestId('concept-read')).toHaveTextContent('KiH fixes heavy chains')
  expect(screen.queryByLabelText('Markdown')).not.toBeInTheDocument()
  await user.click(await screen.findByTestId('citation'))
  expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/paper_2025.pdf', 'p3_chunk2'), data: 'source' })
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(screen.getByLabelText('Markdown')).toHaveValue(disk.body)
  await user.click(screen.getByRole('button', { name: 'Read' }))
  expect(screen.getByTestId('concept-read')).toBeInTheDocument()
})

it('[R-DESK-06] a draft in progress reopens in the editor', async () => {
  useDrafts.setState({ notes: { c_02: { ...disk, body: 'half-written' } } })
  render(<ConceptEditor id="c_02" />)
  expect(await screen.findByLabelText('Markdown')).toHaveValue('half-written')
})

it('[R-DESK-06] related sources are searched and picked by file name, removed from their chip, and a vanished file is flagged', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { rerender } = render(<RelatedRaw value={['raw/paper_2025.pdf', 'raw/gone.pdf']} files={['raw/paper_2025.pdf', 'raw/notes.md']} onChange={onChange} />)
  expect(screen.getByTitle('This source is no longer in the knowledge base')).toBeInTheDocument()
  await user.click(screen.getByRole('combobox', { name: 'Related sources' }))
  await user.type(screen.getByRole('combobox', { name: 'Related sources' }), 'notes')
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /notes\.md/ }).querySelector('button')!)
  expect(onChange).toHaveBeenLastCalledWith(['raw/paper_2025.pdf', 'raw/gone.pdf', 'raw/notes.md'])
  await user.click(screen.getByRole('button', { name: 'Remove gone.pdf' }))
  expect(onChange).toHaveBeenLastCalledWith(['raw/paper_2025.pdf'])
  rerender(<RelatedRaw value={[]} files={[]} onChange={onChange} />)
  await user.click(screen.getByRole('combobox', { name: 'Related sources' }))
  expect(screen.getByText('No match')).toBeInTheDocument()
})

const conflicted = () => {
  // My draft started from hash h0; the file on disk is at h1 now.
  useDrafts.setState({ notes: { c_02: { ...disk, hash: 'h0', body: '## Pairing\n\nMy rewrite.' } } })
  render(<ConceptEditor id="c_02" />)
}

it('[R-DESK-06] on a version conflict the draft can be compared with the disk version line by line', async () => {
  const user = userEvent.setup()
  conflicted()
  const alert = await screen.findByRole('alert')
  expect(within(alert).getByText('File changed on disk. Your draft is preserved.')).toBeInTheDocument()
  expect(screen.queryByTestId('conflict-diff')).not.toBeInTheDocument()
  await user.click(within(alert).getByRole('button', { name: 'Compare' }))
  const diff = screen.getByTestId('conflict-diff')
  expect(diff).toHaveTextContent('− KiH fixes heavy chains')
  expect(diff).toHaveTextContent('+ My rewrite.')
  expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled()
})

it('[R-DESK-06] “Overwrite with my version” saves the draft against the current disk hash and clears the draft; “Load disk version” drops it', async () => {
  const user = userEvent.setup()
  conflicted()
  await user.click(await screen.findByRole('button', { name: 'Overwrite with my version' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ hash: 'h1', body: '## Pairing\n\nMy rewrite.' }) }))
  await waitFor(() => expect(useDrafts.getState().notes.c_02).toBeUndefined())
  useDrafts.setState({ notes: { c_02: { ...disk, hash: 'h0', body: 'mine again' } } })
  fireEvent.click(await screen.findByRole('button', { name: 'Load disk version' }))
  fireEvent.click(within(screen.getByTestId('discard-ask')).getByRole('button', { name: 'Load disk version' }))
  expect(useDrafts.getState().notes.c_02).toBeUndefined()
})

it('[R-DESK-06] a parent that was deleted is named as such, not shown as the root', async () => {
  vi.mocked(fake().note).mockResolvedValue({ ...disk, parent_id: 'c_gone' })
  const user = userEvent.setup()
  render(<ConceptEditor id="c_02" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const parent = screen.getByLabelText(/Parent/i) as HTMLSelectElement
  expect(parent.value).toBe('c_gone')
  expect(within(parent).getByRole('option', { name: 'Deleted concept' })).toBeInTheDocument()
})

it('[R-DESK-06] a concept that cannot be read keeps the draft and offers a retry; one that is gone says so without one', async () => {
  useDrafts.setState({ notes: { c_02: { ...disk, body: 'half-written' } } })
  vi.mocked(fake().note).mockRejectedValueOnce(new Error('EACCES: permission denied'))
  const { unmount } = render(<ConceptEditor id="c_02" />)
  expect(await screen.findByTestId('concept-gone')).toHaveTextContent('could not be read just now')
  expect(screen.getByLabelText('Markdown')).toHaveValue('half-written')
  fireEvent.click(within(screen.getByTestId('concept-gone')).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByTestId('concept-gone')).toBeNull())
  unmount()
  vi.mocked(fake().note).mockRejectedValueOnce(new Error('Missing concept'))
  render(<ConceptEditor id="c_02" />)
  expect(await screen.findByTestId('concept-gone')).toHaveTextContent('no longer on disk')
  expect(within(screen.getByTestId('concept-gone')).queryByRole('button', { name: 'Retry' })).toBeNull()
})

it('[R-DESK-06] two changes in the same moment both reach the draft', async () => {
  const user = userEvent.setup()
  render(<ConceptEditor id="c_02" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const title = screen.getByLabelText('Title')
  fireEvent.change(title, { target: { value: 'New title' } })
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'New body' } })
  expect(useDrafts.getState().notes.c_02).toMatchObject({ title: 'New title', body: 'New body' })
})

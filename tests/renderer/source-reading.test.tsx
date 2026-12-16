import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { FileText } from 'lucide-react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { SourceView } from '../../src/renderer/source/SourceView'
import { sourceTabId } from '../../src/renderer/source/tab'
import { RawRow } from '../../src/renderer/shell/RawRow'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import type { SourceOutline, SourcePassage } from '../../src/shared/workspace'
import { fake } from './fake-sinter'

const outline: SourceOutline = {
  source: 'raw/paper.pdf',
  title: 'Paper',
  sections: [
    { id: 's1', title: '1. Introduction' },
    { id: 's2', title: '2. Methods' }
  ],
  chunks: [
    { id: 'p1_chunk1', sectionId: 's1', page: 1 },
    { id: 'p2_chunk1', sectionId: 's2', page: 2 },
    { id: 'p3_chunk1', sectionId: 's2', page: 3 }
  ]
}
const passage = (chunkId: string): SourcePassage => ({
  source: 'raw/paper.pdf',
  chunkId,
  page: 1,
  range: null,
  title: 'Paper',
  sectionTitle: '',
  anchor: `[^raw/paper.pdf#${chunkId}]`,
  fingerprint: 'f',
  status: 'valid',
  text: `text of ${chunkId}`,
  before: '',
  after: '',
  extraction: 'text',
  risk: [],
  render: null
})

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ target: null })
  vi.mocked(fake().source.outline).mockResolvedValue(outline)
  vi.mocked(fake().source.read).mockImplementation(async (_s, id) => passage(id))
})

it('[R-ING-26] steps through the fragments in order, shows the position, and jumps to a section', async () => {
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p2_chunk1')} />)
  expect(await screen.findByText('text of p2_chunk1')).toBeInTheDocument()
  expect(screen.getByTestId('source-position')).toHaveTextContent('Section 2 of 3')
  fireEvent.click(screen.getByRole('button', { name: 'Next section ›' }))
  expect(await screen.findByText('text of p3_chunk1')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Next section ›' })).toBeDisabled()
  // The contents list jumps to any fragment.
  fireEvent.click(screen.getByTestId('source-position'))
  expect(screen.getByRole("option", { selected: true })).toHaveFocus()
  fireEvent.click(within(screen.getByRole('listbox', { name: 'Contents' })).getAllByRole('option')[0]!)
  expect(await screen.findByText('text of p1_chunk1')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '‹ Previous section' })).toBeDisabled()
  expect(screen.getByTestId('source-position')).toHaveTextContent('Section 1 of 3')
})

it('[R-ING-26] a source with a single fragment has no stepper', async () => {
  vi.mocked(fake().source.outline).mockResolvedValue({ ...outline, chunks: [outline.chunks[0]!] })
  render(<SourceView id={sourceTabId('raw/paper.pdf', 'p1_chunk1')} />)
  expect(await screen.findByText('text of p1_chunk1')).toBeInTheDocument()
  expect(screen.queryByTestId('source-stepper')).not.toBeInTheDocument()
})

it('[R-ING-26] clicking an ingested file opens it at its first fragment; one that is not ingested only says so', async () => {
  const { rerender } = render(<RawRow file={{ file: 'raw/paper.pdf', name: 'paper.pdf', kind: 'pdf', indexed: true }} status={undefined} Icon={FileText} />)
  fireEvent.click(screen.getByRole('button', { name: 'paper.pdf' }))
  await waitFor(() => expect(useLearning.getState().target).toMatchObject({ id: sourceTabId('raw/paper.pdf', 'p1_chunk1'), data: 'source' }))
  useLearning.setState({ target: null })
  rerender(<RawRow file={{ file: 'raw/scan.pdf', name: 'scan.pdf', kind: 'pdf', indexed: false }} status={undefined} Icon={FileText} />)
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'scan.pdf' })))
  expect(useLearning.getState().target).toBeNull()
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Ingest it first to read it', action: { label: 'Ingest now' } })
  useToasts.getState().toasts[0]!.action!.run()
  expect(fake().ingest.file).toHaveBeenCalledWith('raw/scan.pdf')
})

it('[R-ING-25] a queued or running file has a cancel button; one that is not being processed does not', () => {
  const file = { file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf' as const, indexed: false }
  const { rerender } = render(<RawRow file={file} status={{ file: 'raw/a.pdf', state: 'summarizing' }} Icon={FileText} />)
  fireEvent.click(screen.getByTestId('raw-cancel'))
  expect(fake().ingest.cancel).toHaveBeenCalledWith('raw/a.pdf')
  rerender(<RawRow file={file} status={{ file: 'raw/a.pdf', state: 'queued' }} Icon={FileText} />)
  expect(screen.getByTestId('raw-cancel')).toBeInTheDocument()
  rerender(<RawRow file={file} status={{ file: 'raw/a.pdf', state: 'failed', problem: { kind: 'no_route', task: 'pdf_vision' } }} Icon={FileText} />)
  expect(screen.queryByTestId('raw-cancel')).not.toBeInTheDocument()
  rerender(<RawRow file={file} status={undefined} Icon={FileText} />)
  expect(screen.queryByTestId('raw-cancel')).not.toBeInTheDocument()
})

it('[R-ING-26] each fragment opens at its top, and ← / → turn the page unless a text box is in use', async () => {
  const scrollTo = vi.fn()
  Element.prototype.scrollTo = scrollTo as never
  const id = sourceTabId('raw/paper.pdf', 'p2_chunk1')
  useLearning.setState({ active: { id, title: 'Paper', data: 'source' } })
  render(<SourceView id={id} />)
  expect(await screen.findByText('text of p2_chunk1')).toBeInTheDocument()
  expect(document.activeElement).toBe(screen.getByTestId('source-view'))
  scrollTo.mockClear()
  fireEvent.keyDown(screen.getByTestId('source-view'), { key: 'ArrowRight' })
  expect(await screen.findByText('text of p3_chunk1')).toBeInTheDocument()
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0 }))
  fireEvent.keyDown(screen.getByTestId('source-view'), { key: 'ArrowRight' })
  expect(screen.getByText('text of p3_chunk1')).toBeInTheDocument()
  // Inside the open contents list the arrow keys keep their own meaning.
  fireEvent.click(screen.getByTestId('source-position'))
  fireEvent.keyDown(screen.getByRole('listbox', { name: 'Contents' }), { key: 'ArrowLeft' })
  fireEvent.keyDown(document.activeElement ?? screen.getByTestId('source-view'), { key: 'Escape' })
  expect(screen.getByText('text of p3_chunk1')).toBeInTheDocument()
  fireEvent.keyDown(screen.getByTestId('source-view'), { key: 'ArrowLeft', metaKey: true })
  expect(screen.getByText('text of p3_chunk1')).toBeInTheDocument()
  fireEvent.keyDown(screen.getByTestId('source-view'), { key: 'ArrowLeft' })
  expect(await screen.findByText('text of p2_chunk1')).toBeInTheDocument()
})

it('[R-ING-26] a source page takes the keyboard only when it is the tab being looked at and nobody is typing elsewhere', async () => {
  const id = sourceTabId('raw/paper.pdf', 'p2_chunk1')
  // Another tab is the active one: this page, opened beside it, leaves the focus alone.
  useLearning.setState({ active: { id: 'c_02', title: 'x.md', data: 'concept' } })
  const first = render(<SourceView id={id} />)
  expect(await screen.findByText('text of p2_chunk1')).toBeInTheDocument()
  expect(document.activeElement).not.toBe(screen.getByTestId('source-view'))
  first.unmount()
  // It is the active tab but a text box somewhere has the focus: still not taken.
  useLearning.setState({ active: { id, title: 'Paper', data: 'source' } })
  const box = document.createElement('input')
  document.body.append(box)
  box.focus()
  const second = render(<SourceView id={id} />)
  expect(await screen.findByText('text of p2_chunk1')).toBeInTheDocument()
  expect(document.activeElement).toBe(box)
  second.unmount()
  box.remove()
})

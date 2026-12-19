import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { FileText } from 'lucide-react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { RawRow } from '../../src/renderer/shell/RawRow'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import type { IngestStatus } from '../../src/shared/workspace'
import { fake, sampleView } from './fake-sinter'

const file = (over = {}) => ({ file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf' as const, indexed: false, ...over })
const row = (status?: IngestStatus, f = file()) => render(<RawRow file={f} status={status} Icon={FileText} />)

beforeEach(async () => {
  await setLanguage('en')
  useLearning.setState({ ingest: [] })
})
afterEach(() => vi.useRealTimers())

it('[R-ING-24] a file that is not ingested has a button that ingests it', () => {
  row()
  expect(screen.getByTestId('raw-dot')).toHaveClass('bg-blind')
  fireEvent.click(screen.getByRole('button', { name: 'Ingest' }))
  expect(fake().ingest.file).toHaveBeenCalledWith('raw/a.pdf')
})

it('[R-ING-24] each step shows its name, which of the three steps it is, and how long it has been running', () => {
  vi.useFakeTimers()
  const { rerender } = row({ file: 'raw/a.pdf', state: 'parsing' })
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Parsing · 0s')
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Step 1 of 3')
  expect(screen.getByTestId('raw-dot')).toHaveClass('bg-accent-fg')
  act(() => void vi.advanceTimersByTime(3000))
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Parsing · 3s')
  rerender(<RawRow file={file()} status={{ file: 'raw/a.pdf', state: 'summarizing' }} Icon={FileText} />)
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Summarizing · 0s')
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Step 2 of 3')
  rerender(<RawRow file={file()} status={{ file: 'raw/a.pdf', state: 'kickoff' }} Icon={FileText} />)
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Step 3 of 3')
})

it('[R-ING-24] reading scanned pages shows n/m and a progress bar; a queued file is waiting, not running', () => {
  row({ file: 'raw/a.pdf', state: 'vision', progress: { done: 3, total: 12 } })
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Reading pages 3/12')
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3')
  expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '25%' })
})

it('[R-ING-24] a queued file shows it is waiting, an ingested one shows a check with its section count, a failed one its reason and a retry', () => {
  const { unmount } = row({ file: 'raw/a.pdf', state: 'queued' })
  expect(screen.getByTestId('raw-state')).toHaveTextContent(/^Queued$/)
  expect(screen.getByTestId('raw-dot')).toHaveClass('bg-blind')
  unmount()
  const done = row(undefined, file({ indexed: true, sections: 12 }))
  expect(screen.getByTestId('raw-done')).toHaveTextContent('✓ Ingested')
  expect(screen.getByTestId('raw-done')).toHaveAttribute('title', '12 sections')
  expect(screen.getByTestId('raw-dot')).toHaveClass('bg-mastered')
  done.unmount()
  row({ file: 'raw/a.pdf', state: 'failed', problem: { kind: 'no_route', task: 'pdf_vision' } })
  expect(screen.getByTestId('raw-dot')).toHaveClass('bg-danger')
  expect(screen.getByTestId('raw-problem')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Failed · Retry'))
  expect(fake().ingest.file).toHaveBeenCalledWith('raw/a.pdf')
})

it('[R-ING-24] the raw/ header offers “Ingest all” only when two or more files are waiting for it, and skips the ones already being processed', () => {
  const raw = [
    file({ file: 'raw/a.md', name: 'a.md', kind: 'text' as const }),
    file({ file: 'raw/b.md', name: 'b.md', kind: 'text' as const }),
    file({ file: 'raw/c.md', name: 'c.md', kind: 'text' as const }),
    file({ file: 'raw/d.pdf', name: 'd.pdf', indexed: true })
  ]
  useWorkspace.setState({ view: sampleView({ raw }) })
  useLearning.setState({ ingest: [{ file: 'raw/c.md', state: 'parsing' }] })
  render(<LeftPane />)
  const all = screen.getByRole('button', { name: 'Ingest all (2)' })
  fireEvent.click(all)
  expect(vi.mocked(fake().ingest.file).mock.calls.map((c) => c[0])).toEqual(['raw/a.md', 'raw/b.md'])
  act(() => useLearning.setState({ ingest: [{ file: 'raw/c.md', state: 'parsing' }, { file: 'raw/a.md', state: 'queued' }] }))
  expect(screen.queryByRole('button', { name: /Ingest all/ })).not.toBeInTheDocument()
  expect(within(screen.getAllByTestId('raw-row')[3]!).getByTestId('raw-done')).toBeInTheDocument()
})

it('[R-ING-24] while ingesting, the file name keeps its own line with the cancel button, and the stage, count and time sit on a second line', () => {
  const { container } = row({ file: 'raw/a.pdf', state: 'vision', progress: { done: 3, total: 12 } }, file({ name: 'a-very-long-file-name-that-would-be-squeezed.pdf' }))
  const first = container.querySelector('[data-testid="raw-row"] > div') as HTMLElement
  expect(first).toContainElement(screen.getByRole('button', { name: 'a-very-long-file-name-that-would-be-squeezed.pdf' }))
  expect(first).toContainElement(screen.getByTestId('raw-cancel'))
  expect(first).not.toContainElement(screen.getByTestId('raw-state'))
  expect(screen.getByTestId('raw-state')).toHaveTextContent('Reading pages 3/12')
  expect(screen.getByTestId('raw-cancel')).toHaveAccessibleName('Cancel · a-very-long-file-name-that-would-be-squeezed.pdf')
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { fileDiff, whenParts } from '../../src/renderer/overlays/diff'
import { HistoryModal } from '../../src/renderer/overlays/HistoryModal'
import { fake } from './fake-sinter'

const long = (n: number, mark = '') => Array.from({ length: n }, (_, i) => `line ${i + 1}${mark && i === 20 ? mark : ''}`).join('\n') + '\n'

it('[R-SNAP-06] a diff keeps three lines of context around each change and folds the rest', () => {
  const d = fileDiff(long(40), long(40, ' CHANGED'))
  expect(d.added).toBe(1)
  expect(d.removed).toBe(1)
  const texts = d.rows.map((r) => (r.kind === 'skip' ? `skip ${r.count}` : `${r.kind}:${r.text}`))
  expect(texts).toEqual(['skip 17', 'same:line 18', 'same:line 19', 'same:line 20', 'removed:line 21', 'added:line 21 CHANGED', 'same:line 22', 'same:line 23', 'same:line 24', 'skip 16'])
  expect(fileDiff(long(40), long(40, ' CHANGED'), Infinity).rows.some((r) => r.kind === 'skip')).toBe(false)
  expect(fileDiff('a\nb\n', 'a\nb\n')).toEqual({ rows: [{ kind: 'skip', count: 2 }], added: 0, removed: 0 })
  expect(fileDiff('a\nb\n', 'a\nb\n', Infinity).rows).toHaveLength(2)
})

it('[R-SNAP-06] a snapshot time is shown as just now, minutes ago, today, yesterday or a date, all in local time', () => {
  const now = new Date(2026, 11, 13, 15, 0, 0)
  const at = (d: number, h: number, m: number, sec = 0) => new Date(2026, 11, d, h, m, sec).toISOString()
  expect(whenParts(at(13, 14, 59, 30), now)).toMatchObject({ kind: 'now', time: '14:59' })
  expect(whenParts(at(13, 14, 48), now)).toMatchObject({ kind: 'minutes', minutes: 12, time: '14:48' })
  expect(whenParts(at(13, 9, 5), now)).toMatchObject({ kind: 'today', time: '09:05' })
  expect(whenParts(at(12, 23, 10), now)).toMatchObject({ kind: 'yesterday', time: '23:10' })
  expect(whenParts(at(8, 7, 30), now)).toMatchObject({ kind: 'date', date: '12-08', time: '07:30' })
  expect(whenParts('not a time', now)).toBeNull()
})

beforeEach(async () => {
  await setLanguage('en')
  const entries = [{ snapshot_id: 'snap_1', ts: new Date(Date.now() - 12 * 60000).toISOString(), actor: 'user' as const, reason: 'edit', affected_files: ['concepts/a.md'], absent: [] }]
  vi.mocked(fake().history.list).mockResolvedValue(entries as never)
})

it('[R-SNAP-06] the list shows readable times with the exact time on hover; a small change is open, a big one is folded with its counts', async () => {
  vi.mocked(fake().preview).mockResolvedValue([
    { file: 'concepts/a.md', before: long(40), after: long(40, ' CHANGED') },
    { file: 'concepts/big.md', before: '', after: long(100) }
  ] as never)
  render(<HistoryModal close={() => {}} />)
  const item = await screen.findByRole('button', { name: /min ago/ })
  expect(item).toHaveTextContent(/12 min ago · \d\d:\d\d/)
  expect(item.querySelector('span')).toHaveAttribute('title', expect.stringMatching(/\d/))
  fireEvent.click(item)
  const files = await screen.findAllByTestId('history-file')
  expect(files[0]).toHaveAttribute('open')
  expect(files[0]).toHaveTextContent('+1')
  expect(within(files[0]!).getAllByTestId('diff-skip')).toHaveLength(2)
  expect(files[1]).not.toHaveAttribute('open')
  expect(files[1]).toHaveTextContent('+100')
  fireEvent.click(within(files[0]!).getByRole('button', { name: 'Show the whole file' }))
  expect(within(files[0]!).queryByTestId('diff-skip')).not.toBeInTheDocument()
})

it('[R-SNAP-06] after pressing Restore the confirmation can be cancelled without leaving the snapshot', async () => {
  vi.mocked(fake().preview).mockResolvedValue([{ file: 'concepts/a.md', before: 'a\n', after: 'b\n' }] as never)
  render(<HistoryModal close={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: /min ago/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
  expect(screen.getByRole('button', { name: 'Confirm restore' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Confirm restore' })).not.toBeInTheDocument()
  expect(screen.getByTestId('history-file')).toBeInTheDocument()
  expect(fake().history.restore).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }))
  await waitFor(() => expect(fake().history.restore).toHaveBeenCalledWith('snap_1'))
})

it('[R-SNAP-06] the list says it is loading before it says there is nothing, a preview shows it is loading, and Restore cannot be sent twice', async () => {
  let listed!: (v: never[]) => void
  vi.mocked(fake().history.list).mockImplementation(() => new Promise((r) => (listed = r as never)))
  const first = render(<HistoryModal close={() => {}} />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading…')
  expect(screen.queryByText(/Nothing|empty/i)).not.toBeInTheDocument()
  listed([])
  await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument())
  first.unmount()
  const entries = [{ snapshot_id: 'snap_1', ts: new Date(Date.now() - 12 * 60000).toISOString(), actor: 'user' as const, reason: 'edit', affected_files: ['concepts/a.md'], absent: [] }]
  vi.mocked(fake().history.list).mockResolvedValue(entries as never)
  let shown!: (v: unknown) => void
  vi.mocked(fake().preview).mockImplementation(() => new Promise((r) => (shown = r as (v: unknown) => void)))
  let restored!: () => void
  vi.mocked(fake().history.restore).mockImplementation(() => new Promise<undefined>((r) => (restored = () => r(undefined))))
  const close = vi.fn()
  render(<HistoryModal close={close} />)
  fireEvent.click(await screen.findByRole('button', { name: /min ago/ }))
  expect(await screen.findByTestId('history-loading')).toBeInTheDocument()
  shown([{ file: 'concepts/a.md', before: 'a\n', after: 'b\n' }])
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }))
  expect(await screen.findByRole('button', { name: 'Restoring…' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Restoring…' }))
  expect(fake().history.restore).toHaveBeenCalledTimes(1)
  restored()
  await waitFor(() => expect(close).toHaveBeenCalled())
})

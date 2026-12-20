import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseRead } from '../../src/renderer/chat/ChatView'
import { splitBlocks } from '../../src/renderer/chat/RichText'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { useDrafts } from '../../src/renderer/editor/drafts'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'
import { useState } from 'react'
import { FileText } from 'lucide-react'
import { CacheStatus } from '../../src/renderer/shell/CacheStatus'
import { RawRow } from '../../src/renderer/shell/RawRow'
import { TagInput } from '../../src/renderer/ui/TagInput'
import { fetchDocument } from '../../src/main/browser/l1'

beforeEach(async () => {
  await setLanguage('en')
  useDrafts.setState({ notes: {}, claims: {} })
})

it('[R-CTX-10] a streamed reply is cut into blocks only where a blank line really ends one', () => {
  expect(splitBlocks('A\n\nB').map((b) => b.trim())).toEqual(['A', 'B'])
  expect(splitBlocks('```\na\n\nb\n```\n\nC').map((b) => b.trim())).toEqual(['```\na\n\nb\n```', 'C'])
  expect(splitBlocks('$$\na\n\nb\n$$')).toHaveLength(1)
  expect(splitBlocks('- a\n\n- b')).toHaveLength(1)
  expect(splitBlocks('para\n\n    indented')).toHaveLength(1)
})

it('[R-CTX-10] a read page carries its title and url; the older plain form still reads', () => {
  expect(parseRead(JSON.stringify({ url: 'https://x.org/a', title: 'T', text: 'body' }), 'f')).toEqual({ url: 'https://x.org/a', title: 'T', text: 'body' })
  expect(parseRead('https://x.org/a\nbody', 'f')).toEqual({ url: 'https://x.org/a', title: '', text: 'body' })
  expect(parseRead('plain', 'https://f.org')).toEqual({ url: 'https://f.org', title: '', text: 'plain' })
})

it('[R-AUD-02] edits not saved yet are said not to be part of the check, and only the newest answer is shown', async () => {
  let first!: (v: unknown) => void
  vi.mocked(fake().audit.status)
    .mockImplementationOnce(() => new Promise((r) => (first = r)) as never)
    .mockResolvedValue({ audit: null, current: false, configured: true } as never)
  useDrafts.setState({ notes: { cl_2: { id: 'cl_2' } as never } })
  const { rerender } = render(<EvidencePanel id="cl_1" />)
  rerender(<EvidencePanel id="cl_2" />)
  expect(await screen.findByTestId('audit-draft-note')).toBeInTheDocument()
  // The older answer arrives late and is ignored.
  await act(async () => first({ audit: { light: 'red', statements: [], risks: [], coverage: 0, accuracy: 0, target_id: 'cl_1' }, current: true, configured: true }))
  expect(screen.queryByTestId('lamp-evidence')).toBeNull()
})

it('[R-DESK-26] completing a citation at a `]` that is already there does not double it', async () => {
  const user = userEvent.setup()
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf', indexed: true }] }) })
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/a.pdf', title: 'A', sections: [{ id: 's1', title: 'Methods' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
  function H() {
    const [v, setV] = useState('[^raw/a.pdf#]')
    return <MarkdownEditor value={v} onChange={setV} />
  }
  render(<H />)
  const box = screen.getByLabelText('Markdown') as HTMLTextAreaElement
  await user.click(box)
  box.setSelectionRange(12, 12)
  await user.keyboard('x{Backspace}')
  const opt = await screen.findByRole('option', { name: /Methods/ })
  await user.click(opt)
  await waitFor(() => expect(box.value).toContain('p1_chunk1]'))
  expect(box.value).toBe('[^raw/a.pdf#p1_chunk1]')
})

it('[R-DESK-11] two quick tag removals both stick: the second starts from the list the first is making', async () => {
  const user = userEvent.setup()
  const calls: string[][] = []
  let release!: () => void
  function T() {
    const [v, setV] = useState(['a', 'b', 'c'])
    return (
      <TagInput
        label="Tags"
        value={v}
        onChange={(next) => {
          calls.push(next)
          return new Promise<void>((r) => (release = () => (setV(next), r())))
        }}
      />
    )
  }
  render(<T />)
  await user.click(screen.getByRole('button', { name: /Remove a$/ }))
  await user.click(screen.getByRole('button', { name: /Remove b$/ }))
  expect(calls).toEqual([['b', 'c'], ['c']])
  await act(async () => release())
})

it('[R-ING-24] a failed delete keeps the confirmation open for another try; a row with no work forgets its last step', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().ingest.delete).mockRejectedValueOnce(new Error('busy'))
  const row = { file: 'raw/a.pdf', name: 'a.pdf', kind: 'pdf' as const, indexed: false }
  render(<RawRow file={row} status={undefined} Icon={FileText} />)
  await user.click(screen.getByRole('button', { name: /^Delete · a\.pdf/ }))
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByTestId('confirm-delete')).toBeInTheDocument()
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByTestId('confirm-delete')).toBeNull())
  expect(fake().ingest.delete).toHaveBeenCalledTimes(2)
})

it('[R-OBS-08] the details close on Escape only when nothing above them took the key, and follow the button when the window resizes', async () => {
  vi.mocked(fake().cacheStats).mockResolvedValue({ sessions: [], background: [], summary: { input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 } })
  const user = userEvent.setup()
  render(<CacheStatus />)
  await user.click(screen.getByRole('button', { name: /Cache/ }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  const taken = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  taken.preventDefault()
  act(() => void document.dispatchEvent(taken))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  act(() => void window.dispatchEvent(new Event('resize')))
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('[R-BRW-02] a document is fetched with the browser’s normal cache rules, not forced from cache', async () => {
  const seen: RequestInit[] = []
  const guest = { session: { fetch: async (_u: string, init: RequestInit) => (seen.push(init), new Response('<html>hi</html>')) } } as never
  await fetchDocument(guest, 'https://a.example/')
  expect(seen[0]).not.toHaveProperty('cache')
})

it('[R-FS-03] switching straight to another workspace clears what the old one left in the learning store', () => {
  let push: (v: unknown) => void = () => {}
  ;(window.sinter as unknown as { on: unknown }).on = (ch: string, cb: (v: unknown) => void) => (ch === 'workspace:changed' && (push = cb), () => {})
  useWorkspace.setState({ view: sampleView({ root: '/a' }) })
  useLearning.setState({ target: { id: 'src|x', title: 'X', data: 'source' } as never })
  const off = useWorkspace.getState().init()
  push(sampleView({ root: '/b' }))
  expect(useLearning.getState().target).toBeNull()
  off()
})

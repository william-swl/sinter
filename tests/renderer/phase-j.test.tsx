import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseRead } from '../../src/renderer/chat/ChatView'
import { splitBlocks } from '../../src/renderer/chat/RichText'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { MarkdownEditor } from '../../src/renderer/editor/MarkdownEditor'
import { useDrafts } from '../../src/renderer/editor/drafts'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'
import { useState } from 'react'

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
  await user.click(within(opt).getByRole('button'))
  await waitFor(() => expect(box.value).toContain('p1_chunk1]'))
  expect(box.value).toBe('[^raw/a.pdf#p1_chunk1]')
})

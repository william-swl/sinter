import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '../../src/renderer/chat/ChatView'
import { RichText, splitBlocks } from '../../src/renderer/chat/RichText'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import type { Citation } from '../../src/shared/workspace'
import { fake } from './fake-sinter'

const session = (id = 'sess_1') =>
  ({
    id, title: 'Q', conceptId: null, questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false,
    messages: [{ id: 'm_1', at: 't', role: 'assistant', text: 'Answer' }],
    context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
  }) as never

beforeEach(async () => {
  await setLanguage('en')
  useLearning.setState({ drafts: {} })
})

it('[R-CTX-10] a four-backtick block is not cut by the three-backtick line inside it, and a fence is closed only by its own character', () => {
  const text = '````md\n```js\nx\n\ny\n```\n\nz\n````\n\nafter'
  expect(splitBlocks(text).map((b) => b.trim())).toEqual(['````md\n```js\nx\n\ny\n```\n\nz\n````', 'after'])
  expect(splitBlocks('~~~\na\n```\n\nb\n~~~\n\nc').map((b) => b.trim())).toEqual(['~~~\na\n```\n\nb\n~~~', 'c'])
})

it('[R-CTX-10] a very long reply is split in one pass: many blank lines cost no more than a few', () => {
  const text = Array.from({ length: 20000 }, (_, i) => `p${i}`).join('\n\n')
  const started = performance.now()
  expect(splitBlocks(text)).toHaveLength(20000)
  expect(performance.now() - started).toBeLessThan(2000)
})

it('[R-CTX-06] the same passage cited twice is read once, and the chip names its tooltip', async () => {
  const user = userEvent.setup()
  let release!: (v: unknown) => void
  vi.mocked(fake().source.read).mockImplementation(() => new Promise((r) => (release = r)) as never)
  const cite = (n: number): Citation => ({ raw: `[^raw/a.md#c${n}]`, source: 'raw/a.md', chunkId: 'c1', status: 'valid', page: null } as never)
  render(<RichText text={'A [^raw/a.md#c1] B [^raw/a.md#c1]'} citations={[cite(1)]} />)
  const chips = screen.getAllByTestId('citation')
  await user.hover(chips[0]!)
  await user.hover(chips[1]!)
  expect(fake().source.read).toHaveBeenCalledTimes(1)
  expect(chips[1]).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id)
  await act(async () => release({ text: 'passage' }))
})

it('[R-CTX-15] Enter on an exactly typed command with a leading space runs it instead of completing it again', async () => {
  const user = userEvent.setup()
  render(<ChatView session={session()} />)
  const box = screen.getByRole('textbox') as HTMLTextAreaElement
  await user.type(box, ' /claim')
  await user.keyboard('{Enter}')
  expect(box.value).not.toBe('/claim ')
})

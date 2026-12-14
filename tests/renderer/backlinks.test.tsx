import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConceptEditor } from '../../src/renderer/editor/ConceptEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const q = (over: Record<string, unknown>) => QueueItemSchema.parse({ id: 'q_1', question: 'Q', source: 'kickoff', status: 'open', created_at: '2026-12-14', parent_concept_id: 'c_02', ...over })

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({
    view: sampleView({
      claims: [
        { id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_02'] },
        { id: 'cl_2', title: 'Unrelated claim', status: 'hypothesis', slug: 'u', file: 'claims/u.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_01'] }
      ]
    })
  })
  useLearning.setState({
    target: null,
    queue: [
      q({ id: 'q_open', question: 'How does chain pairing fail?' }),
      q({ id: 'q_done', question: 'Already answered', status: 'resolved' }),
      q({ id: 'q_old', question: 'Put away', archived: true }),
      q({ id: 'q_sess', question: 'Explored one', status: 'exploring', session_id: 'sess_1' }),
      q({ id: 'q_else', question: 'Other concept', parent_concept_id: 'c_01' })
    ]
  })
  vi.mocked(fake().note).mockResolvedValue({ id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: ['raw/paper_2025.pdf', 'raw/gone.pdf'], body: 'Body text', hash: 'h' } as never)
})

it('[R-DESK-18] a concept page ends with what refers to it — claims, open questions, sessions — and each one opens', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().session.open).mockResolvedValue({ id: 'sess_1', title: 'Explore: chain pairing', conceptId: 'c_02', questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false, messages: [], context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 } })
  render(<ConceptEditor id="c_02" />)
  const box = await screen.findByTestId('backlinks')
  expect(box).toHaveTextContent('Related')
  expect(within(box).getByText('Knobs drive pairing')).toBeInTheDocument()
  expect(within(box).queryByText('Unrelated claim')).not.toBeInTheDocument()
  expect(within(box).getByText('How does chain pairing fail?')).toBeInTheDocument()
  for (const hidden of ['Already answered', 'Put away', 'Other concept']) expect(within(box).queryByText(hidden)).not.toBeInTheDocument()
  expect(within(box).getByText('Explore: chain pairing')).toBeInTheDocument()
  await user.click(within(box).getByText('Knobs drive pairing'))
  expect(useLearning.getState().target).toMatchObject({ id: 'cl_1', data: 'claim' })
  await user.click(within(box).getByText('Explore: chain pairing'))
  await waitFor(() => expect(fake().session.open).toHaveBeenCalledWith('sess_1'))
})

it('[R-DESK-18] the files a page points at are chips that open them, and one that is gone is struck through and marked', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper_2025.pdf', title: 'P', sections: [{ id: 's1', title: 'Intro' }], chunks: [{ id: 'p1_chunk1', sectionId: 's1', page: 1 }] })
  render(<ConceptEditor id="c_02" />)
  const chips = await screen.findByTestId('read-related')
  expect(within(chips).getByTestId('source-deleted')).toHaveTextContent('raw/gone.pdf · Source deleted')
  await user.click(within(chips).getByRole('button', { name: 'paper_2025.pdf' }))
  await waitFor(() => expect(fake().source.outline).toHaveBeenCalledWith('raw/paper_2025.pdf'))
})

it('[R-DESK-18] with nothing pointing at the concept the list says so', async () => {
  useLearning.setState({ queue: [] })
  useWorkspace.setState({ view: sampleView() })
  render(<ConceptEditor id="c_02" />)
  expect(await screen.findByTestId('backlinks')).toHaveTextContent('Nothing refers to this concept yet.')
})

it('[R-DESK-18] starting an exploration from the list cannot be sent twice while it is on its way', async () => {
  const user = userEvent.setup()
  let finish!: () => void
  const explore = vi.fn(() => new Promise<void>((r) => (finish = r)))
  useLearning.setState({ explore } as never)
  render(<ConceptEditor id="c_02" />)
  const row = await screen.findByText('How does chain pairing fail?')
  await user.click(row)
  await user.click(screen.getByRole('button', { name: /How does chain pairing fail\?/ }))
  expect(explore).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: /Opening…/ })).toBeDisabled()
  finish()
  await waitFor(() => expect(screen.getByRole('button', { name: 'How does chain pairing fail?' })).toBeEnabled())
})

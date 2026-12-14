import type { SessionView } from '../../src/shared/workspace'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { QueueItemSchema } from '../../src/shared/schema'
import { fake, sampleView } from './fake-sinter'

const q = QueueItemSchema.parse({
  id: 'q_1',
  question: 'Why?',
  source: 'kickoff',
  status: 'open',
  created_at: '2026-12-12',
  parent_concept_id: 'c_02'
})
beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ ready: false, view: null })
  fake().state.view = sampleView()
  vi.mocked(fake().queue.list).mockResolvedValue([q])
  render(<App />)
  await screen.findByText('Why?')
})

it('[R-Q-01] sends slash, bubble and selected text to the session bridge', async () => {
  const api = fake()
  vi.mocked(api.queue.explore).mockResolvedValue({
    id: 'sess_1',
    title: 'Why?',
    conceptId: 'c_02',
    questionId: q.id,
    parentSessionId: null,
    createdAt: q.created_at,
    summary: '',
    summaryFinal: false,
    busy: false,
    messages: [{ id: 'm_1', at: q.created_at, role: 'assistant', text: 'Sample answer', bubbles: ['How?'] }],
    context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
  })
  vi.mocked(api.session.send).mockResolvedValue({ queued: q })
  vi.mocked(api.session.queueBubble).mockResolvedValue(q)
  vi.mocked(api.session.queueSelection).mockResolvedValue(q)
  fireEvent.click(screen.getByText(/Explore ↗/))
  const input = await screen.findByPlaceholderText(/Ask a question/)
  fireEvent.change(input, { target: { value: '/q Next?' } })
  expect(screen.getByText('Queue only')).toBeVisible()
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' })
  })
  expect(api.session.send).toHaveBeenCalledWith('sess_1', '/q Next?')
  await act(async () => {
    fireEvent.click(screen.getByText('How?'))
  })
  expect(api.session.queueBubble).toHaveBeenCalledWith('sess_1', 'm_1', 0)
  window.getSelection()!.selectAllChildren(screen.getByText('Sample answer'))
  await act(async () => {
    fireEvent.keyDown(window, { metaKey: true, key: 'j' })
  })
  expect(api.session.queueSelection).toHaveBeenCalledWith('sess_1', 'Sample answer')
})

it('[R-Q-03] confirms evidence and updates the badge from main', () => {
  act(() =>
    fake().emit('queue:changed', [
      {
        ...q,
        status: 'suspected_resolved',
        suspected_evidence: { confidence: 0.9, draft_answer: 'Evidence', session_id: 'sess_1', detected_at: q.created_at }
      }
    ])
  )
  expect(screen.getByText(/90% · Evidence/)).toBeVisible()
  fireEvent.click(screen.getByText('Confirm resolution'))
  expect(fake().queue.confirm).toHaveBeenCalledWith(q.id)
  act(() => fake().emit('queue:changed', [{ ...q, status: 'resolved' }]))
  expect(screen.getByText('Resolved')).toBeVisible()
  expect(screen.queryByText('Confirm resolution')).toBeNull()
})

it('[R-COMP-02] flushes the countdown and shows progress', () => {
  act(() => fake().emit('compiler:changed', { state: 'debouncing', pending: 1, nextAt: q.created_at, concepts: [] }))
  fireEvent.click(screen.getByText('Compile now'))
  expect(fake().compiler.flush).toHaveBeenCalled()
  act(() => fake().emit('compiler:changed', { state: 'running', pending: 1 }))
  expect(screen.getByText('Compiling')).toBeInTheDocument()
  act(() => fake().emit('compiler:changed', { state: 'idle' }))
  expect(screen.getByText('SSOT synced')).toBeInTheDocument()
})

it('[R-ING-10] imports files dropped on the vault and retries failed ingestion', () => {
  const file = new File(['abc'], 'doc.txt')
  fireEvent.drop(screen.getByTestId('left-tree'), { dataTransfer: { files: [file] } })
  expect(fake().ingest.importFiles).toHaveBeenCalledWith([file])
  act(() => fake().emit('ingest:changed', [{ file: 'raw/paper_2025.pdf', state: 'failed', problem: { kind: 'invalid_output', message: 'invalid' } }]))
  fireEvent.click(screen.getByText('Failed · Retry'))
  expect(fake().ingest.file).toHaveBeenCalledWith('raw/paper_2025.pdf')
})

it('ignores a late exploration response after a workspace switch', async () => {
  let finish!: (s: SessionView) => void
  const pending = new Promise<SessionView>((resolve) => {
    finish = resolve
  })
  vi.mocked(fake().queue.explore).mockReturnValue(pending)
  fireEvent.click(screen.getByText(/Explore ↗/))
  await act(async () => fake().emit('workspace:changed', sampleView({ root: '/tmp/another' })))
  await act(async () =>
    finish({
      id: 'old',
      title: 'Old',
      conceptId: null,
      questionId: q.id,
      parentSessionId: null,
      createdAt: q.created_at,
      summary: '',
      summaryFinal: false,
      busy: false,
      messages: [],
      context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 }
    })
  )
  expect(screen.getByTestId('no-session')).toBeVisible()
})

it('[R-Q-08] a claim challenge shows its impact and conflict and links back to the claim', async () => {
  const challenge = QueueItemSchema.parse({
    id: 'q_2',
    question: 'Does a shape-blind design pair as well?',
    source: 'claim_challenge',
    source_ref: { type: 'claim', id_or_url: 'cl_1', excerpt: '' },
    challenge_id: 'ch_1',
    impact: 'high',
    conflict_flag: true,
    status: 'open',
    created_at: '2026-12-13'
  })
  act(() => fake().emit('queue:changed', [q, challenge]))
  const badge = await screen.findByTestId('challenge-badge')
  expect(badge).toHaveTextContent('Claim challenge')
  expect(badge).toHaveTextContent('Impact: high')
  expect(badge).toHaveTextContent('Conflicts with a held belief')
  expect(screen.getByText('Why?')).toBeVisible()
})

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TabNode } from 'react-resizable-panels'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Kind } from '../../src/renderer/dock/layout'
import { setLanguage } from '../../src/renderer/i18n'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { sourceTabId } from '../../src/renderer/source/tab'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

const tab = (id: string, data: Kind) => ({ id, data, title: id }) as unknown as TabNode<Kind>

beforeEach(async () => {
  await setLanguage('en')
  vi.mocked(fake().session.open).mockResolvedValue({ id: 'sess_1', title: 'Explore: chain pairing', conceptId: null, questionId: null, parentSessionId: null, createdAt: 't', summary: '', summaryFinal: false, busy: false, messages: [], context: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 } })
  localStorage.clear()
  useLearning.setState({ active: null, target: null, ingest: [] })
  useWorkspace.setState({
    view: sampleView({
      claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'knobs', file: 'claims/knobs.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }],
      raw: [
        { file: 'raw/paper_2025.pdf', name: 'paper_2025.pdf', kind: 'pdf', indexed: true },
        { file: 'raw/notes.md', name: 'notes.md', kind: 'text', indexed: true }
      ]
    })
  })
})

it('[R-DESK-10] the filter narrows every list by name, opens folded sections while it is used, and Escape clears it', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  await user.click(screen.getByRole('button', { name: /Sources/ }))
  expect(screen.queryByText('paper_2025.pdf')).not.toBeVisible()
  await user.type(screen.getByLabelText('Filter…'), 'pAPer')
  expect(screen.getByText('paper_2025.pdf')).toBeVisible()
  expect(screen.queryByText('notes.md')).not.toBeInTheDocument()
  expect(screen.queryByText('Chain pairing')).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.getByLabelText('Filter…')).toHaveValue('')
  expect(screen.getByText('Chain pairing')).toBeInTheDocument()
})

it('[R-DESK-10] sections fold and the choice is remembered', async () => {
  const user = userEvent.setup()
  const { unmount } = render(<LeftPane />)
  const header = screen.getByRole('button', { name: /Concept notes/, expanded: true })
  await user.click(header)
  expect(screen.getByRole('button', { name: /Concept notes/, expanded: false })).toBeInTheDocument()
  expect(document.getElementById('left-concepts')).toHaveAttribute('hidden')
  unmount()
  render(<LeftPane />)
  expect(document.getElementById('left-concepts')).toHaveAttribute('hidden')
  await user.click(screen.getByRole('button', { name: /Concept notes/, expanded: false }))
  expect(document.getElementById('left-concepts')).not.toHaveAttribute('hidden')
})

it('[R-DESK-10] the open tab is highlighted in the list — concept, claim, session, or the file behind a source tab', () => {
  render(<LeftPane />)
  const row = (name: RegExp) => screen.getByText(name).closest('.l-row')!
  expect(row(/Chain pairing/)).not.toHaveClass('active')
  act(() => useLearning.setState({ active: tab('c_02', 'concept') }))
  expect(row(/Chain pairing/)).toHaveClass('active')
  expect(row(/Core architecture/)).not.toHaveClass('active')
  act(() => useLearning.setState({ active: tab('cl_1', 'claim') }))
  expect(row(/Knobs drive pairing/)).toHaveClass('active')
  act(() => useLearning.setState({ active: tab('sess_1', 'chat') }))
  expect(row(/Explore: chain pairing/)).toHaveClass('active')
  act(() => useLearning.setState({ active: tab(sourceTabId('raw/paper_2025.pdf', 'p1_chunk1'), 'source') }))
  expect(screen.getByTestId('left-tree').querySelector('[data-testid="raw-row"].active')).toHaveTextContent('paper_2025.pdf')
  act(() => useLearning.setState({ active: tab('index', 'index') }))
  expect(row(/Overview/)).toHaveClass('active')
})

it('[R-DESK-10] ↑ and ↓ move the focus through the rows, from the filter box down and back up, and stop at the ends', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  await user.click(screen.getByLabelText('Filter…'))
  await user.keyboard('{ArrowDown}')
  expect(document.activeElement).toHaveTextContent('Overview')
  await user.keyboard('{ArrowDown}')
  expect(document.activeElement).toHaveTextContent('Core architecture')
  await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}')
  expect(document.activeElement).toHaveTextContent('Overview')
  const rows = within(screen.getByTestId('left-tree')).getAllByRole('button').filter((b) => b.hasAttribute('data-nav'))
  for (let i = 0; i < rows.length + 3; i++) await user.keyboard('{ArrowDown}')
  expect(document.activeElement).toBe(rows.at(-1))
  await user.keyboard('{Enter}')
  expect(useLearning.getState().target ?? useLearning.getState().active).toBeDefined()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(rows.at(-2))
})

it('[R-DESK-13] ↑ and ↓ skip the rows of a folded section instead of getting lost in them', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  await user.click(screen.getByRole('button', { name: /Concept notes/, expanded: true }))
  await user.click(screen.getByLabelText('Filter…'))
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(document.activeElement).not.toHaveTextContent('Core architecture')
  expect(document.activeElement?.closest('[hidden]')).toBeNull()
  expect(document.activeElement).toHaveAttribute('data-nav')
})

it('[R-DESK-16] the claims header counts what needs a look — not yet checked, yellow, red, hit by changes — and each count filters the list', async () => {
  const user = userEvent.setup()
  const base = { slug: 's', file: 'claims/s.md', status: 'hypothesis' as const, related_concepts: [] }
  useWorkspace.setState({
    view: sampleView({
      claims: [
        { ...base, id: 'cl_a', title: 'Alpha claim', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false },
        { ...base, id: 'cl_b', title: 'Beta claim', evidence_light: 'yellow', rigor_light: 'untested', impact_alert: true },
        { ...base, id: 'cl_c', title: 'Gamma claim', evidence_light: 'green', rigor_light: 'challenged', impact_alert: false }
      ]
    })
  })
  render(<LeftPane />)
  const summary = screen.getByTestId('claim-summary')
  expect(within(summary).getByRole('button', { name: '1 to check' })).toBeInTheDocument()
  expect(within(summary).getByRole('button', { name: '2 yellow' })).toBeInTheDocument()
  expect(within(summary).getByRole('button', { name: '1 hit by changes' })).toBeInTheDocument()
  expect(within(summary).queryByRole('button', { name: /red/ })).not.toBeInTheDocument()
  await user.click(within(summary).getByRole('button', { name: '2 yellow' }))
  expect(screen.queryByText('Alpha claim')).not.toBeInTheDocument()
  expect(screen.getByText('Beta claim')).toBeInTheDocument()
  expect(screen.getByText('Gamma claim')).toBeInTheDocument()
  await user.click(within(summary).getByRole('button', { name: '2 yellow' }))
  expect(screen.getByText('Alpha claim')).toBeInTheDocument()
})

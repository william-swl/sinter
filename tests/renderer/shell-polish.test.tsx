import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ActivityView } from '../../src/renderer/logs/ActivityView'
import { setLanguage } from '../../src/renderer/i18n'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { middleEllipsis } from '../../src/renderer/shell/StatusBar'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { ProviderPanel } from '../../src/renderer/workspace/ProviderPanel'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  localStorage.clear()
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-DESK-31] a provider that is only being checked raises no alert; failures are counted once per provider', () => {
  const base = { circuit: { open: false as const }, configErrors: [], models: {} }
  useWorkspace.setState({ providers: { ...base, providers: [{ id: 'a', type: 'cli', ok: null }, { id: 'b', type: 'cli', ok: true, detail: 'v' }] } })
  const { container, rerender } = render(<ProviderPanel />)
  expect(container).toBeEmptyDOMElement()
  act(() => useWorkspace.setState({ providers: { ...base, providers: [{ id: 'a', type: 'cli', ok: false, detail: 'x' }], circuit: { open: true, providers: [{ id: 'a', cause: { kind: 'failures', count: 3 } }] } as never } }))
  rerender(<ProviderPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Hide provider details' }))
  expect(screen.getByTestId('provider-summary')).toHaveTextContent('1 AI service')
})

it('[R-DESK-31] a claim filter whose claims are all gone stops applying, so the list is never left empty with nothing to undo', () => {
  const claim = (id: string, light: string) => ({ id, title: `Claim ${id}`, status: 'hypothesis', slug: id, file: `claims/${id}.md`, evidence_light: light, rigor_light: 'untested', impact_alert: false, related_concepts: [] })
  useWorkspace.setState({ view: sampleView({ claims: [claim('cl_1', 'red'), claim('cl_2', 'green')] as never }) })
  render(<LeftPane />)
  fireEvent.click(screen.getByRole('button', { name: /1 red/ }))
  expect(screen.queryByText('Claim cl_2')).not.toBeInTheDocument()
  act(() => useWorkspace.setState({ view: sampleView({ claims: [claim('cl_1', 'green'), claim('cl_2', 'green')] as never }) }))
  expect(screen.getByText('Claim cl_1')).toBeInTheDocument()
  expect(screen.getByText('Claim cl_2')).toBeInTheDocument()
})

it('[R-DESK-31] a long path is cut in the middle and keeps its start and the workspace name', () => {
  expect(middleEllipsis('/Users/me/Sinter/bispecific-antibodies')).toBe('/Users/me/Sinter/bispecific-antibodies')
  expect(middleEllipsis('/Users/me/Documents/research/projects/2026/antibodies/bispecific-pairing-study')).toBe('/Users/me/…/antibodies/bispecific-pairing-study')
})

it('[R-DESK-31] the activity feed says it is loading and offers a retry when it cannot be read, dates older events, filters, and opens the file an event is about', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().logs).mockRejectedValueOnce(new Error('x'))
  const long = '2020-01-02T10:00:00.000Z'
  useWorkspace.setState({ view: sampleView({ raw: [{ file: 'raw/paper.pdf', name: 'paper.pdf', kind: 'pdf', indexed: true }] }) })
  render(<ActivityView />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the logs')
  vi.mocked(fake().logs).mockResolvedValue([
    { ts: long, trace_id: 't', event: 'ingest.done', payload: { file: 'raw/paper.pdf', sections: 3 } },
    { ts: new Date().toISOString(), trace_id: 't', event: 'error.caught', payload: { where: 'engine' } }
  ] as never)
  vi.mocked(fake().source.outline).mockResolvedValue({ source: 'raw/paper.pdf', title: 'P', sections: [{ id: 's', title: 'S' }], chunks: [{ id: 'p1_chunk1', sectionId: 's', page: 1 }] })
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  const list = await screen.findByTestId('activity-list')
  expect([...list.querySelectorAll('small')].at(-1)).toHaveTextContent(/^\d+\/\d+ \d\d:\d\d$/)
  await user.click(within(list).getByRole('button', { name: /paper\.pdf/ }))
  await waitFor(() => expect(useLearning.getState().target).toMatchObject({ data: 'source' }))
  await user.click(screen.getByRole('button', { name: 'Problems' }))
  expect(within(screen.getByTestId('activity-list')).getAllByRole('listitem')).toHaveLength(1)
})

it('[R-DESK-31] inside the settings dialog there is no “Open settings” button', () => {
  const base = { circuit: { open: false as const }, configErrors: [], models: {} }
  useWorkspace.setState({ providers: { ...base, providers: [{ id: 'a', type: 'cli', ok: false, detail: 'x' }] } })
  const { rerender } = render(<ProviderPanel />)
  expect(screen.queryByRole('button', { name: 'Open settings' })).not.toBeNull()
  rerender(<ProviderPanel full />)
  expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull()
})

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClaimEditor } from '../../src/renderer/claims/ClaimEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { RelatedRaw } from '../../src/renderer/editor/shared'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

const doc = { id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', related_concepts: [], related_raw: [], evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, updated_at: 't', body: '## Claim\n\nx\n', hash: 'h1' }

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useLearning.setState({ dropped: null, active: null, ingest: [] })
  useWorkspace.setState({
    view: sampleView({
      claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: [] }]
    })
  })
})

it('[R-DESK-15] a raw file is deleted only after a confirmation that says it cannot be restored, and its tabs are dropped', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  const row = screen.getAllByTestId('raw-row')[0]!
  await user.click(within(row).getByRole('button', { name: /^Delete/ }))
  const dialog = screen.getByTestId('confirm-delete')
  expect(dialog).toHaveTextContent('system Trash')
  expect(fake().ingest.delete).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await user.click(within(row).getByRole('button', { name: /^Delete/ }))
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().ingest.delete).toHaveBeenCalledWith('raw/paper_2025.pdf'))
  expect(useLearning.getState().dropped).toEqual({ file: 'raw/paper_2025.pdf' })
})

it('[R-DESK-15] a claim is deleted from its editor after a confirmation that says History can restore it', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.read).mockResolvedValue(doc as never)
  render(<ClaimEditor id="cl_1" />)
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  expect(screen.getByTestId('confirm-delete')).toHaveTextContent('restore the claim file from History')
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().claims.delete).toHaveBeenCalledWith({ id: 'cl_1', hash: 'h1' }))
  expect(useLearning.getState().dropped).toEqual({ id: 'cl_1' })
})

it('[R-DESK-15] the + on the claims header makes a blank claim and opens it in the editor', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.create).mockResolvedValue({ id: 'cl_new', file: 'claims/untitled-claim.md' })
  render(<LeftPane />)
  await user.click(screen.getByRole('button', { name: 'New claim' }))
  await waitFor(() => expect(fake().claims.create).toHaveBeenCalledWith({ title: 'Untitled claim', claim: 'Write the claim here.' }))
  expect(useLearning.getState().target).toMatchObject({ id: 'cl_new', data: 'claim' })
})

it('[R-DESK-15] a session is renamed in place (Enter saves, Esc cancels) and deleted after a confirmation', async () => {
  const user = userEvent.setup()
  render(<LeftPane />)
  const title = useWorkspace.getState().view!.sessions[0]!.title
  await user.click(screen.getByRole('button', { name: `Rename · ${title}` }))
  const box = screen.getByRole('textbox', { name: 'Rename' })
  await user.clear(box)
  await user.type(box, 'Knobs and holes{Enter}')
  await waitFor(() => expect(fake().session.rename).toHaveBeenCalledWith(useWorkspace.getState().view!.sessions[0]!.id, 'Knobs and holes'))
  await user.click(screen.getByRole('button', { name: `Rename · ${title}` }))
  await user.keyboard('{Escape}')
  expect(fake().session.rename).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: `Delete · ${title}` }))
  expect(screen.getByTestId('confirm-delete')).toHaveTextContent('cannot be restored from History')
  await user.click(within(screen.getByTestId('confirm-delete')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fake().session.delete).toHaveBeenCalled())
  await waitFor(() => expect(useLearning.getState().dropped).toEqual({ id: useWorkspace.getState().view!.sessions[0]!.id }))
})

it('[R-DESK-15] a reference to a deleted source is struck through and marked, and can still be removed', () => {
  const onChange = vi.fn()
  render(<RelatedRaw value={['raw/gone.pdf', 'raw/here.pdf']} files={['raw/here.pdf']} onChange={onChange} />)
  expect(screen.getAllByTestId('source-deleted')).toHaveLength(1)
  expect(screen.getByTestId('source-deleted')).toHaveTextContent('Source deleted')
  act(() => screen.getByRole('button', { name: /raw\/gone\.pdf/ }).click())
  expect(onChange).toHaveBeenCalledWith(['raw/here.pdf'])
})

it('[R-DESK-15] while a delete is under way the buttons are disabled and it cannot be sent twice', async () => {
  const user = userEvent.setup()
  let done!: () => void
  vi.mocked(fake().ingest.delete).mockImplementation(() => new Promise<void>((r) => (done = r)))
  render(<LeftPane />)
  await user.click(within(screen.getAllByTestId('raw-row')[0]!).getByRole('button', { name: /^Delete/ }))
  const dialog = screen.getByTestId('confirm-delete')
  const confirm = within(dialog).getByRole('button', { name: 'Delete' })
  await user.click(confirm)
  expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await user.keyboard('{Escape}')
  expect(screen.getByTestId('confirm-delete')).toBeInTheDocument()
  expect(fake().ingest.delete).toHaveBeenCalledTimes(1)
  done()
  await waitFor(() => expect(screen.queryByTestId('confirm-delete')).not.toBeInTheDocument())
})

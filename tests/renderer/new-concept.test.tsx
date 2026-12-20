import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { NewConceptDialog } from '../../src/renderer/overlays/NewConceptDialog'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { useNewConcept } from '../../src/renderer/store/newConcept'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useNewConcept.setState({ open: false, parent: 'root' })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-DESK-14] the + on the concepts header opens a dialog that creates a concept under the chosen parent', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().change).mockResolvedValue('ok')
  render(
    <>
      <LeftPane />
      <NewConceptDialog />
    </>
  )
  await user.click(screen.getByRole('button', { name: 'New concept' }))
  const parent = useWorkspace.getState().view!.concepts[0]!
  await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Mispairing')
  await user.selectOptions(screen.getByRole('combobox', { name: /parent/i }), parent.id)
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(useWorkspace.getState().view!.root, { kind: 'add', title: 'Mispairing', parent: parent.id }))
  await waitFor(() => expect(screen.queryByTestId('new-concept')).not.toBeInTheDocument())
})

it('[R-DESK-14] a failed create keeps the dialog open with the title and says why, in the dialog itself', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().change).mockResolvedValue('conflict')
  render(<NewConceptDialog />)
  act(() => useNewConcept.getState().show())
  await user.type(screen.getByRole('textbox', { name: 'Title' }), 'X')
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  expect(await screen.findByTestId('new-concept-problem')).toHaveTextContent('already exists')
  expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('X')
  expect(screen.getByRole('button', { name: 'Add concept' })).toBeEnabled()
  await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Y')
  expect(screen.queryByTestId('new-concept-problem')).not.toBeInTheDocument()
  vi.mocked(fake().change).mockRejectedValue(new Error('x'))
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  expect(await screen.findByTestId('new-concept-problem')).toHaveTextContent('could not be created')
})

it('[R-DESK-14] a create that returns after the dialog was closed does not close the next one', async () => {
  const user = userEvent.setup()
  let answer!: (v: 'ok') => void
  vi.mocked(fake().change).mockImplementation(() => new Promise((r) => (answer = r as typeof answer)))
  render(<NewConceptDialog />)
  act(() => useNewConcept.getState().show())
  await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Late')
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  // The workspace is replaced (the dialog's form goes away) and another dialog is opened before the answer comes.
  act(() => useWorkspace.setState({ view: { ...sampleView(), root: '/elsewhere' } }))
  act(() => useNewConcept.getState().show())
  expect(screen.getByTestId('new-concept')).toBeInTheDocument()
  await act(async () => answer('ok'))
  expect(screen.getByTestId('new-concept')).toBeInTheDocument()
})

it('[R-DESK-14] opens only the newly listed id for a duplicate title', async () => {
  const { useLearning } = await import('../../src/renderer/store/learning')
  const view = sampleView()
  const old = view.concepts[0]!
  const user = userEvent.setup()
  vi.mocked(fake().change).mockResolvedValue('ok')
  render(<NewConceptDialog />)
  act(() => useNewConcept.getState().show('root', { title: old.title }))
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  act(() => useWorkspace.setState({ view: { ...view, concepts: [...view.concepts, { ...old, id: 'other', parent_id: old.id }, { ...old, id: 'added', parent_id: 'root' }] } }))
  expect(useLearning.getState().target?.id).toBe('added')
})

it('[R-DESK-14] while the concept is being added the dialog cannot be cancelled or closed', async () => {
  const user = userEvent.setup()
  let done!: (v: string) => void
  vi.mocked(fake().change).mockImplementation(() => new Promise<string>((r) => (done = r)) as never)
  render(<NewConceptDialog />)
  act(() => useNewConcept.getState().show())
  await user.type(await screen.findByRole('textbox', { name: 'Title' }), 'X')
  await user.click(screen.getByRole('button', { name: 'Add concept' }))
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await user.keyboard('{Escape}')
  expect(screen.getByTestId('new-concept')).toBeInTheDocument()
  await act(async () => done('conflict'))
})

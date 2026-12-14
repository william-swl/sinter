import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { CompilerPill } from '../../src/renderer/shell/CompilerPill'
import { useLearning } from '../../src/renderer/store/learning'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ view: sampleView() })
})

it('[R-COMP-08] a failed compile opens a list of what waits and why it failed, with Retry now and Skip this batch', async () => {
  const user = userEvent.setup()
  const concept = useWorkspace.getState().view!.concepts[0]!
  useLearning.setState({ compiler: { state: 'error', pending: 2, concepts: [concept.id], problem: { kind: 'invalid_output', task: 'wiki_compiler' } as never } })
  render(<CompilerPill />)
  expect(screen.queryByTestId('compiler-detail')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Compilation failed' }))
  const detail = screen.getByTestId('compiler-detail')
  expect(detail).toHaveTextContent('2 waiting')
  expect(detail).toHaveTextContent(concept.title)
  expect(within(detail).getByTestId('compiler-problem')).not.toBeEmptyDOMElement()
  // One way to retry (on the pill itself) and one way to skip, which asks first.
  expect(within(detail).queryByRole('button', { name: 'Retry now' })).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Retry now' })).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Retry now' }))
  expect(fake().compiler.flush).toHaveBeenCalled()
  await user.click(within(detail).getByRole('button', { name: 'Skip this batch' }))
  expect(within(detail).getByTestId('skip-confirm')).toHaveTextContent('Skip 2 waiting batch(es)?')
  expect(fake().compiler.skip).not.toHaveBeenCalled()
  await user.click(within(detail).getByRole('button', { name: 'Cancel' }))
  expect(within(detail).queryByTestId('skip-confirm')).not.toBeInTheDocument()
  await user.click(within(detail).getByRole('button', { name: 'Skip this batch' }))
  await user.click(within(screen.getByTestId('skip-confirm')).getByRole('button', { name: 'Skip this batch' }))
  await waitFor(() => expect(fake().compiler.skip).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.queryByTestId('compiler-detail')).not.toBeInTheDocument())
})

it('[R-COMP-08] while it is only waiting, the list shows the concepts and offers Compile now but no skip; Esc closes it', async () => {
  const user = userEvent.setup()
  const concept = useWorkspace.getState().view!.concepts[0]!
  useLearning.setState({ compiler: { state: 'debouncing', pending: 1, nextAt: new Date(Date.now() + 20000).toISOString(), concepts: [concept.id] } })
  render(<CompilerPill />)
  await user.click(screen.getByRole('button', { name: /Compiling in/ }))
  const detail = screen.getByTestId('compiler-detail')
  expect(within(detail).queryByRole('button', { name: 'Skip this batch' })).not.toBeInTheDocument()
  expect(within(detail).queryByRole('button')).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Compile now' })).toHaveLength(1)
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('compiler-detail')).not.toBeInTheDocument()
})

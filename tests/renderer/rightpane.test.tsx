import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { RightPane } from '../../src/renderer/shell/RightPane'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ ready: true, view: sampleView({ invalid: [] }), recent: [], providers: null, traceId: null })
})

it('[R-DESK-03] asking for the queue switches the right pane back to it without rebuilding the pane', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<RightPane queueRequest={0} />)
  await user.click(screen.getByRole('tab', { name: 'Graph' }))
  expect(screen.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true')
  const tablist = screen.getByRole('tablist')
  rerender(<RightPane queueRequest={1} />)
  expect(screen.getByRole('tab', { name: /Queue/ })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tablist')).toBe(tablist)
  rerender(<RightPane queueRequest={1} />)
  await user.click(screen.getByRole('tab', { name: 'Graph' }))
  expect(screen.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true')
})

it('[R-GRAPH-04] the map starts afresh in another workspace: what was half done in the first is not carried over', async () => {
  const user = userEvent.setup()
  render(<RightPane />)
  await user.click(screen.getByRole('tab', { name: 'Graph' }))
  await user.click(screen.getByRole('button', { name: 'New concept' }))
  expect(screen.getByLabelText('New top-level concept…')).toBeInTheDocument()
  act(() => useWorkspace.setState({ view: { ...sampleView({ invalid: [] }), root: '/another/workspace' } }))
  expect(screen.queryByLabelText('New top-level concept…')).not.toBeInTheDocument()
})

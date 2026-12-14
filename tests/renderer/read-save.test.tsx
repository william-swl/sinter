import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClaimEditor } from '../../src/renderer/claims/ClaimEditor'
import { draftIds, useDrafts } from '../../src/renderer/editor/drafts'
import { ConceptEditor } from '../../src/renderer/editor/ConceptEditor'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

const note = { id: 'c_02', title: 'Chain pairing', parent_id: 'c_01', status: 'exploring', related_raw: [], body: 'Body text', hash: 'h' }
const claim = { id: 'cl_1', title: 'Knobs', status: 'hypothesis', related_concepts: [], related_raw: [], evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, updated_at: 't', body: '## Claim\n\nx\n', hash: 'h1' }

beforeEach(async () => {
  await setLanguage('en')
  useDrafts.setState({ notes: {}, claims: {} })
  useWorkspace.setState({ view: sampleView() })
})

it('[R-DESK-06] a concept with unsaved text can still be saved from the reading view, by button and by ⌘S', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().note).mockResolvedValue(note as never)
  vi.mocked(fake().change).mockResolvedValue('ok')
  render(<ConceptEditor id="c_02" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'half written' } })
  await user.click(screen.getByRole('button', { name: 'Read' }))
  expect(screen.getByTestId('unsaved')).toHaveTextContent('Unsaved changes')
  fireEvent.keyDown(screen.getByTestId('concept-read'), { key: 's', metaKey: true })
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'edit' })))
  await waitFor(() => expect(draftIds()).toEqual([]))
  expect(screen.queryByTestId('unsaved')).not.toBeInTheDocument()
})

it('[R-DESK-07] a claim with unsaved text shows the mark and a Save button in the reading view too', async () => {
  const user = userEvent.setup()
  vi.mocked(fake().claims.read).mockResolvedValue(claim as never)
  vi.mocked(fake().claims.update).mockResolvedValue('ok')
  render(<ClaimEditor id="cl_1" />)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'half written' } })
  await user.click(screen.getByRole('button', { name: 'Read' }))
  expect(screen.getByTestId('unsaved')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Save/ }))
  await waitFor(() => expect(fake().claims.update).toHaveBeenCalled())
  await waitFor(() => expect(draftIds()).toEqual([]))
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { EvidencePanel } from '../../src/renderer/claims/EvidencePanel'
import { setLanguage } from '../../src/renderer/i18n'
import type { EvidenceAudit } from '../../src/shared/audit'
import { fake } from './fake-sinter'

const audit = (over: Partial<EvidenceAudit> = {}): EvidenceAudit => ({
  version: 1,
  target_id: 'cl_1',
  target_kind: 'claim',
  key: 'k',
  audited_at: 't',
  model: 'm',
  statements: [
    { text: 'The CH3 interface forms a knob and a cavity.', verdict: 'supported', reason: '', pairs: [{ anchor: '[^raw/a.md#s1_chunk2]', status: 'valid', supports: true }] },
    { text: 'No homodimer is formed in any condition.', verdict: 'contradicted', reason: 'Source says reduced.', pairs: [{ anchor: '[^raw/gone.pdf#p1_chunk1]', status: 'source_missing', supports: false }] }
  ],
  coverage: 0.5,
  accuracy: 0.5,
  risks: ['contradicted', 'fabricated_anchor'],
  light: 'red',
  ...over
})

beforeEach(async () => {
  await setLanguage('en')
})

it('[R-AUD-02] shows metrics, every risk and each statement’s verdict in words', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit(), current: true, configured: true })
  render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('lamp-evidence')).toHaveTextContent('Evidence: red')
  expect(screen.getByTestId('evidence-panel')).toHaveTextContent('Coverage 50%')
  expect(screen.getByTestId('evidence-panel')).toHaveTextContent('Citation accuracy 50%')
  const risks = screen.getByTestId('audit-risks')
  expect(risks).toHaveTextContent('A passage contradicts or the claim overstates it')
  expect(risks).toHaveTextContent('A citation points to a source or passage that does not exist')
  const statements = screen.getAllByTestId('audit-statement')
  expect(statements[0]).toHaveTextContent('Supported')
  expect(statements[0]).toHaveTextContent('supports it')
  expect(statements[1]).toHaveTextContent('Contradicted or overstated')
  expect(statements[1]).toHaveTextContent('cannot be used (source_missing)')
  expect(screen.queryByTestId('audit-stale')).toBeNull()
})

it('[R-AUD-04] an outdated result is shown as pending and marked outdated, never as the current light', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: audit({ light: 'green', risks: [] }), current: false, configured: true })
  render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('lamp-evidence')).toHaveTextContent('Evidence: pending')
  expect(screen.getByTestId('audit-stale')).toBeVisible()
})

it('[R-AUD-03] without an auditor the panel says so and cannot run; with one, running reports the outcome', async () => {
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: false })
  const { unmount } = render(<EvidencePanel id="cl_1" />)
  expect(await screen.findByTestId('audit-unconfigured')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Run evidence check' })).toBeDisabled()
  unmount()
  vi.mocked(fake().audit.status).mockResolvedValue({ audit: null, current: false, configured: true })
  vi.mocked(fake().audit.run).mockResolvedValue('failed')
  render(<EvidencePanel id="cl_1" />)
  const button = await screen.findByRole('button', { name: 'Run evidence check' })
  fireEvent.click(button)
  await waitFor(() => expect(fake().audit.run).toHaveBeenCalledWith('cl_1'))
  expect(await screen.findByText('The check failed. Try again.')).toBeVisible()
})

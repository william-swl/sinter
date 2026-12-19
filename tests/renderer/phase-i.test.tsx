import { render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LeftPane } from '../../src/renderer/shell/LeftPane'
import { reportImport } from '../../src/renderer/shell/imports'
import { setLanguage } from '../../src/renderer/i18n'
import { useLearning } from '../../src/renderer/store/learning'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ ready: false, view: null, recent: [] })
})

it('[R-FS-03] a workspace that could not be reopened at start says why, instead of showing an unexplained welcome page', async () => {
  vi.mocked(fake().workspace.current).mockResolvedValue(null)
  vi.mocked(fake().workspace.startupFailure).mockResolvedValue({ reason: 'locked', message: 'locked' })
  const off = useWorkspace.getState().init()
  await vi.waitFor(() => expect(useWorkspace.getState().ready).toBe(true))
  expect(useToasts.getState().toasts[0]).toMatchObject({ tone: 'warn', title: 'This workspace is open in another Sinter window' })
  off()
})

it('[R-FS-03] when the first read of the workspace state fails, the window still opens (empty) and says so, not a skeleton for good', async () => {
  vi.mocked(fake().workspace.recent).mockRejectedValueOnce(new Error('x'))
  const off = useWorkspace.getState().init()
  await vi.waitFor(() => expect(useWorkspace.getState().ready).toBe(true))
  expect(useToasts.getState().toasts[0]).toMatchObject({ tone: 'error', title: 'Could not read the workspace state. Try reopening the folder.' })
  off()
})

it('[R-ING-10] a batch import that lost files says how many went in and which did not', () => {
  const done = reportImport({ added: ['raw/a.md'], failed: [{ path: '/x/b.md', reason: 'EACCES' }] })
  expect(done.added).toHaveLength(1)
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Imported 1; 1 could not be imported.', detail: 'b.md — EACCES' })
  useToasts.setState({ toasts: [] })
  reportImport({ added: ['raw/a.md'], failed: [] })
  expect(useToasts.getState().toasts).toHaveLength(0)
})

it('[R-FS-05] a damaged claim file is listed under claims, not mixed in with the concepts', async () => {
  useWorkspace.setState({
    ready: true,
    view: sampleView({
      invalid: [
        { file: 'concepts/bad.md', problem: { kind: 'frontmatter', line: 1, message: 'x' } },
        { file: 'claims/bad-claim.md', problem: { kind: 'frontmatter', line: 1, message: 'x' } }
      ] as never
    })
  })
  useLearning.setState({ active: null })
  render(<LeftPane />)
  const claims = within(screen.getByTestId('claims-section'))
  expect(claims.getByTestId('invalid-file')).toHaveTextContent('bad-claim.md')
  const rows = screen.getAllByTestId('invalid-file')
  expect(rows).toHaveLength(2)
  expect(screen.getByTestId('claims-section')).toContainElement(rows.find((r) => r.textContent?.includes('bad-claim.md')) ?? null)
  expect(screen.getByTestId('claims-section')).not.toContainElement(rows.find((r) => r.textContent?.includes('bad.md') && !r.textContent?.includes('claim')) ?? null)
})

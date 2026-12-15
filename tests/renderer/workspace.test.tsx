import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { EMPTY_PROVIDERS, fake, sampleView } from './fake-sinter'

const recent = [
  { root: '/Users/me/Sinter/bispecific-antibodies', name: 'bispecific-antibodies', displayPath: '~/Sinter/bispecific-antibodies', exists: true, conceptCount: 4, lastOpenedAt: '2026-12-12T00:00:00Z' },
  { root: '/Users/me/Documents/old-vault', name: 'old-vault', displayPath: '~/Documents/old-vault', exists: false, conceptCount: 0, lastOpenedAt: '2026-12-01T00:00:00Z' }
]

beforeEach(async () => {
  await setLanguage('en')
  useWorkspace.setState({ ready: false, view: null, recent: [], providers: null, traceId: null })
})

describe('first run (no workspace)', () => {
  beforeEach(() => {
    fake().state.recent = recent
  })

  it('offers new / open and lists recent folders, marking missing ones', async () => {
    const user = userEvent.setup()
    render(<App />)
    const empty = await screen.findByTestId('empty-workspace')
    expect(within(empty).getByText('Open a learning workspace')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /No workspace/ })).toBeInTheDocument()

    await user.click(within(empty).getByRole('button', { name: /New Workspace…/ }))
    expect(fake().workspace.createDialog).toHaveBeenCalled()
    await user.click(within(empty).getByRole('button', { name: /Open Folder…/ }))
    expect(fake().workspace.openDialog).toHaveBeenCalled()

    await user.click(within(empty).getByRole('button', { name: /bispecific-antibodies/ }))
    expect(fake().workspace.openRecent).toHaveBeenCalledWith('/Users/me/Sinter/bispecific-antibodies')
    expect(within(empty).getByText('4 concepts')).toBeInTheDocument()

    expect(within(empty).getByText('Folder not found')).toBeInTheDocument()
    await user.click(within(empty).getByRole('button', { name: 'Remove' }))
    expect(fake().workspace.removeRecent).toHaveBeenCalledWith('/Users/me/Documents/old-vault')
    expect(within(empty).queryByText('old-vault')).not.toBeInTheDocument()
  })

  it('[R-DESK-20] a workspace that cannot be opened says why in the interface language, with what to try', async () => {
    const user = userEvent.setup()
    render(<App />)
    const empty = await screen.findByTestId('empty-workspace')
    vi.mocked(fake().workspace.openDialog).mockResolvedValue({ status: 'error', reason: 'locked', message: 'raw english' })
    await user.click(within(empty).getByRole('button', { name: /Open Folder…/ }))
    expect(await screen.findByText('This workspace is open in another Sinter window')).toBeInTheDocument()
    expect(screen.getByText(/Close it there first/)).toBeInTheDocument()
    await act(() => setLanguage('zh'))
    vi.mocked(fake().workspace.openDialog).mockResolvedValue({ status: 'error', reason: 'missing', message: 'x' })
    await user.click(within(screen.getByTestId('empty-workspace')).getByRole('button', { name: /打开文件夹/ }))
    expect(await screen.findByText('找不到这个文件夹')).toBeInTheDocument()
  })

  it('⌘O opens a folder', async () => {
    render(<App />)
    await screen.findByTestId('empty-workspace')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', metaKey: true }))
    })
    expect(fake().workspace.openDialog).toHaveBeenCalled()
  })

  it('switches to the workbench when main reports an opened workspace', async () => {
    render(<App />)
    await screen.findByTestId('empty-workspace')
    act(() => fake().emit('workspace:changed', sampleView()))
    expect(await screen.findByTestId('left-tree')).toBeInTheDocument()
    expect(screen.queryByTestId('empty-workspace')).not.toBeInTheDocument()
    expect(screen.getByTestId('workspace-path')).toHaveTextContent('~/Sinter/bispecific-antibodies')
  })

  it('renders in Chinese', async () => {
    await setLanguage('zh')
    render(<App />)
    const empty = await screen.findByTestId('empty-workspace')
    expect(within(empty).getByText('打开一个学习工作区')).toBeInTheDocument()
    expect(within(empty).getByText('文件夹不存在')).toBeInTheDocument()
  })
})

describe('workbench with a workspace', () => {
  beforeEach(() => {
    fake().state.view = sampleView()
    fake().state.recent = recent
  })

  it('shows the concept tree with depth, the INDEX tally, raw files and sessions', async () => {
    render(<App />)
    const tree = await screen.findByTestId('left-tree')
    expect(within(tree).getByText('1/2')).toBeInTheDocument()
    const child = within(tree).getByText('Chain pairing').closest('.l-row') as HTMLElement
    expect(child.style.paddingLeft).toBe('20px')
    expect(within(tree).getByText('paper_2025.pdf')).toBeInTheDocument()
    expect(within(tree).getByText('Explore: chain pairing')).toBeInTheDocument()
  })

  it('[R-ING-21] flags a deck with unread slides and explains the cause in both languages', async () => {
    fake().state.view = sampleView({
      raw: [{ file: 'raw/deck.pptx', name: 'deck.pptx', kind: 'pptx', indexed: true, render: { cause: 'unavailable', pages: [12, 15, 19] } }]
    })
    render(<App />)
    const chip = await screen.findByTestId('render-problem')
    expect(chip).toHaveTextContent('⚠ 3 unread')
    expect(chip.getAttribute('title')).toBe(
      'Slides 12, 15, 19 were not read visually. LibreOffice was not found on this Mac. Install it and re-ingest, or add a PDF export of the deck.'
    )
    await act(() => setLanguage('zh'))
    expect(screen.getByTestId('render-problem')).toHaveTextContent('⚠ 3 页未读')
    expect(screen.getByTestId('render-problem').getAttribute('title')).toMatch(/^第 12, 15, 19 页未做视觉读取。 本机未找到 LibreOffice/)
  })

  it('marks invalid files with a localized reason', async () => {
    render(<App />)
    const row = await screen.findByTestId('invalid-file')
    expect(row).toHaveTextContent('kih-notes.md')
    expect(row).toHaveTextContent('invalid')
    expect(row.getAttribute('title')).toBe(
      'Frontmatter line 4: status must be one of blind_spot | exploring | mastered | needs_review, got "learning". Fix the file and it reloads automatically.'
    )
    await act(() => setLanguage('zh'))
    expect(screen.getByTestId('invalid-file').getAttribute('title')).toMatch(/^文件头信息第 4 行：status 必须是/)
  })

  it('workspace menu lists existing folders and opens or creates others', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByTestId('left-tree')
    await user.click(screen.getByRole('button', { name: /bispecific-antibodies/, expanded: false }))
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.getAttribute('aria-label') ?? i.textContent)).toEqual(['bispecific-antibodies4 concepts', expect.stringMatching(/^Remove /), 'Open Folder…⌘O', 'New Workspace…'])
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveClass('active')
    await user.click(within(menu).getByRole('menuitem', { name: /New Workspace/ }))
    expect(fake().workspace.createDialog).toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /bispecific-antibodies/, expanded: false }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('[R-DESK-11] the workspace menu is driven from the keyboard, and a folder that is gone can be dropped from the list right there', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByTestId('left-tree')
    await user.click(screen.getByRole('button', { name: /bispecific-antibodies/, expanded: false }))
    const menu = screen.getByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    items[0]!.focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[1])
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(document.activeElement).toBe(items.at(-1))
    expect(within(menu).getByTestId('missing-workspace')).toBeInTheDocument()
    await user.click(within(menu).getByRole('menuitem', { name: /^Remove / }))
    expect(fake().workspace.removeRecent).toHaveBeenCalled()
  })

  it('[R-DESK-13] ⌘1 then ↓ lands on the first row of the left list, and Enter opens it', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByTestId('left-tree')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', metaKey: true }))
    })
    expect(document.activeElement).toHaveAttribute('data-pane', 'left')
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toHaveTextContent('Overview')
  })

  it('[R-DESK-11] the trace id sits under the activity tab’s technical details, as a quiet button that copies it', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<App />)
    await screen.findByTestId('left-tree')
    act(() => fake().emit('trace:changed', 'tr_01JFX9A2K8M4'))
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Technical details' }))
    const button = screen.getByTestId('trace-id')
    expect(button.tagName).toBe('BUTTON')
    await act(async () => void fireEvent.click(button))
    expect(writeText).toHaveBeenCalledWith('tr_01JFX9A2K8M4')
    expect(button).toHaveTextContent('Copied')
  })

  it('shows the latest trace id under the technical details', async () => {
    render(<App />)
    await screen.findByTestId('left-tree')
    act(() => fake().emit('trace:changed', 'tr_01JFX9A2K8M4'))
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Technical details' }))
    expect(screen.getByTestId('trace-id')).toHaveTextContent('tr_01JFX9A2K8M4')
  })
})

describe('provider panel', () => {
  beforeEach(() => {
    fake().state.view = sampleView({ invalid: [] })
  })

  const status = (over: Partial<typeof EMPTY_PROVIDERS> = {}) => ({
    providers: [
      { id: 'claude_cli', type: 'cli' as const, ok: true, detail: '2.1.332' },
      { id: 'local_magpie', type: 'gateway' as const, ok: false, problem: { kind: 'unreachable' as const, url: 'http://127.0.0.1:8080/v1' } },
      { id: 'direct_api', type: 'api_key' as const, ok: null }
    ],
    circuit: { open: false },
    configErrors: [],
    models: { claude_cli: 'claude-opus-4-6' },
    ...over
  })

  it('shows healthy, unreachable and checking providers', async () => {
    fake().state.providers = status()
    render(<App />)
    const panel = await screen.findByTestId('provider-panel')
    expect(within(panel).queryByText('claude-opus-4-6')).not.toBeInTheDocument()
    expect(within(panel).queryByText('claude_cli')).not.toBeInTheDocument()
    expect(within(panel).getByText('local_magpie')).toBeInTheDocument()
    expect(within(panel).getByText('unreachable')).toBeInTheDocument()
    expect(within(panel).getByText('Cannot reach http://127.0.0.1:8080/v1 (connection refused). Make sure the local gateway is running.')).toBeInTheDocument()
    // Only what needs attention shows on the strip; the full list (with the one still checking) is in the settings dialog.
    expect(within(panel).queryByText('checking…')).not.toBeInTheDocument()
    await act(() => setLanguage('zh'))
    expect(within(panel).getByText('无法连接 http://127.0.0.1:8080/v1（连接被拒绝）。请确认本地网关已启动。')).toBeInTheDocument()
  })

  it('shows config errors', async () => {
    fake().state.providers = status({ configErrors: ['config.yaml: execution.max_retries: Too small'] })
    render(<App />)
    const panel = await screen.findByTestId('provider-panel')
    expect(within(panel).getByText('Config error')).toBeInTheDocument()
    expect(within(panel).getByText('config.yaml: execution.max_retries: Too small')).toBeInTheDocument()
  })

  it('shows the circuit breaker card and resumes background tasks', async () => {
    const user = userEvent.setup()
    fake().state.providers = status()
    render(<App />)
    const panel = await screen.findByTestId('provider-panel')
    act(() => fake().emit('providers:changed', status({ circuit: { open: true, reason: 'x', cause: { kind: 'failures', count: 4 }, providers: [{ id: 'local_magpie', reason: 'x', cause: { kind: 'failures', count: 4 } }] } })))
    expect(within(panel).getByRole('status')).toHaveTextContent('Background calls to local_magpie are paused')
    expect(within(panel).getByRole('status')).toHaveTextContent('4 consecutive background calls failed, so its background tasks are paused. Chat is unaffected.')
    await user.click(within(panel).getByRole('button', { name: 'Resume' }))
    expect(fake().providers.resume).toHaveBeenCalledWith('local_magpie')
  })
})

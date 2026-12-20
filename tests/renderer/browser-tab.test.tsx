import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { BrowserTab } from '../../src/renderer/browser/BrowserTab'
import { setLanguage } from '../../src/renderer/i18n'
import { useToasts } from '../../src/renderer/store/toasts'
import { fake } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  vi.mocked(fake().browser).mockResolvedValue('')
})

const tab = () => render(<BrowserTab root="/ws" id="web_1" rename={() => {}} />)
const ops = () => vi.mocked(fake().browser).mock.calls.map((c) => c[0].op)

it('[R-BRW-04] back and forward follow what the page can really do, and reload is always there', async () => {
  tab()
  expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', title: 'A', canGoBack: true, canGoForward: false }))
  expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  await waitFor(() => expect(ops()).toContain('back'))
  act(() => fake().emit('browser:update', { id: 'web_1', canGoBack: false, canGoForward: true }))
  expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Forward' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeEnabled()
})

it('[R-BRW-04] the address can be copied and the page opened in the system browser, once a page is loaded', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  tab()
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Open in the system browser' })).toBeDisabled()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://a.example/p'))
  expect(useToasts.getState().toasts[0]).toMatchObject({ title: 'Link copied' })
  fireEvent.click(screen.getByRole('button', { name: 'Open in the system browser' }))
  await waitFor(() => expect(ops()).toContain('external'))
})

it('[R-BRW-04] Ingest waits for its answer: pressed twice it sends once, and it is ready again after the notice', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
  const button = screen.getByRole('button', { name: 'Ingest page' })
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Ingesting…' }))
  expect(ops().filter((o) => o === 'ingest')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Ingesting…' })).toBeDisabled()
  // A download the browser saved in the background is not the answer to this press.
  act(() => fake().emit('browser:update', { id: 'web_1', notice: 'download' }))
  expect(screen.getByRole('button', { name: 'Ingesting…' })).toBeDisabled()
  act(() => fake().emit('browser:update', { id: 'web_1', notice: 'download', manual: true }))
  expect(await screen.findByRole('button', { name: 'Ingest page' })).toBeEnabled()
})

it('[R-BRW-04] if the Ingest request itself fails the button is ready again at once, and a new page also frees it', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
  vi.mocked(fake().browser).mockRejectedValueOnce(new Error('gone'))
  fireEvent.click(screen.getByRole('button', { name: 'Ingest page' }))
  expect(await screen.findByRole('button', { name: 'Ingest page' })).toBeEnabled()
  expect(useToasts.getState().toasts.length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Ingest page' }))
  expect(screen.getByRole('button', { name: 'Ingesting…' })).toBeDisabled()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/next', title: 'B' }))
  expect(await screen.findByRole('button', { name: 'Ingest page' })).toBeEnabled()
})

it('[R-BRW-04] the half-minute fallback of a waiting Ingest button does not outlive the tab', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { unmount } = tab()
    act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ingest page' }))
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('[R-BRW-04] what is typed in the address box survives the page navigating in the background, and Escape brings the page’s own address back', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', title: 'A' }))
  const box = screen.getByLabelText('Address')
  fireEvent.change(box, { target: { value: 'https://typed.example' } })
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://redirected.example/', title: 'B' }))
  expect(box).toHaveValue('https://typed.example')
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(box).toHaveValue('https://redirected.example/')
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://next.example/', title: 'C' }))
  expect(box).toHaveValue('https://next.example/')
})

it('[R-BRW-04] an empty address is not sent, a blank page says how to start, and a blocked address has nothing to retry', async () => {
  tab()
  expect(screen.getByTestId('browser-blank')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeDisabled()
  fireEvent.submit(screen.getByLabelText('Address').closest('form')!)
  expect(ops()).not.toContain('go')
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'file:///x', state: 'blocked' }))
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', state: 'failed' }))
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
})

it('[R-BRW-04] a failed action names what failed, and the download switch goes back when main could not take the change', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', title: 'A', auto: true }))
  vi.mocked(fake().browser).mockRejectedValueOnce(new Error('x'))
  const box = screen.getByRole('switch')
  fireEvent.click(box)
  await waitFor(() => expect(useToasts.getState().toasts[0]?.title).toBe('Could not change the download setting.'))
  await waitFor(() => expect(box).toBeChecked())
  await waitFor(() => expect(box).toBeEnabled())
  vi.mocked(fake().browser).mockRejectedValueOnce(new Error('x'))
  fireEvent.click(screen.getByRole('button', { name: 'Open in the system browser' }))
  await waitFor(() => expect(useToasts.getState().toasts.map((x) => x.title)).toContain('Could not open the page in your browser.'))
})

it('[R-BRW-04] a waiting Ingest is freed only by the answer to it, and when half a minute passes it says so', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    tab()
    act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ingest page' }))
    act(() => fake().emit('browser:update', { id: 'web_1', notice: 'empty' }))
    expect(screen.getByRole('button', { name: 'Ingesting…' })).toBeDisabled()
    await act(async () => void vi.advanceTimersByTime(30_500))
    expect(screen.getByRole('button', { name: 'Ingest page' })).toBeEnabled()
    expect(useToasts.getState().toasts.some((x) => x.title.includes('taking too long'))).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('[R-BRW-05] a bare domain gets https, words are searched, and focusing the box selects it', async () => {
  tab()
  const box = screen.getByLabelText('Address') as HTMLInputElement
  expect(box).toHaveAttribute('placeholder', 'Enter a web address, or search with Google…')
  fireEvent.change(box, { target: { value: 'arxiv.org' } })
  fireEvent.submit(box.closest('form')!)
  await waitFor(() => expect(vi.mocked(fake().browser)).toHaveBeenCalledWith(expect.objectContaining({ op: 'go', url: 'https://arxiv.org' })))
  fireEvent.change(box, { target: { value: 'bispecific antibody' } })
  fireEvent.submit(box.closest('form')!)
  await waitFor(() => expect(vi.mocked(fake().browser)).toHaveBeenCalledWith(expect.objectContaining({ op: 'go', url: 'https://www.google.com/search?q=bispecific%20antibody' })))
  expect(screen.queryByRole('button', { name: 'Go' })).not.toBeInTheDocument()
  box.setSelectionRange(0, 0)
  fireEvent.focus(box)
  expect(box.selectionEnd).toBe(box.value.length)
})

it('[R-BRW-05] while loading the reload button is Stop and a thin progress bar shows; a failed page is a card with Retry and the system browser', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', state: 'loading' }))
  expect(screen.getByRole('progressbar')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Stop loading' }))
  await waitFor(() => expect(vi.mocked(fake().browser)).toHaveBeenCalledWith(expect.objectContaining({ op: 'stop' })))
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', state: 'failed' }))
  const card = screen.getByTestId('browser-error')
  expect(card).toHaveTextContent('https://a.example/')
  expect(within(card).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Open in the system browser' })).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

it('[R-BRW-05] a saved page says so with an Open action for the new file', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/', notice: 'download', file: 'raw/page.md' }))
  const toast = useToasts.getState().toasts[0]!
  expect(toast.detail).toBe('page.md')
  expect(toast.action?.label).toBe('Open')
})

it('[R-BRW-04] updates the engine of an already open tab', async () => {
  const { setSearchEngine } = await import('../../src/renderer/browser/engine')
  tab()
  act(() => setSearchEngine('duckduckgo'))
  expect(screen.getByPlaceholderText(/DuckDuckGo/)).toBeInTheDocument()
  act(() => setSearchEngine('google'))
})

const lastBounds = () => vi.mocked(fake().browser).mock.calls.map((c) => c[0]).filter((c) => c.op === 'bounds').at(-1)

it('[R-BRW-01] a hidden or size-less popup does not hide the page, but a modal dialog does', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
  await waitFor(() => expect(lastBounds()?.enabled).toBe(true))
  const ghost = document.createElement('div')
  ghost.setAttribute('role', 'menu')
  ghost.hidden = true
  const flat = document.createElement('div')
  flat.setAttribute('role', 'dialog')
  document.body.append(ghost, flat)
  await new Promise((r) => setTimeout(r, 60))
  expect(lastBounds()?.enabled).toBe(true)
  const modal = document.createElement('div')
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  document.body.append(modal)
  await waitFor(() => expect(lastBounds()?.enabled).toBe(false))
  ghost.remove()
  flat.remove()
  modal.remove()
})

it('[R-BRW-04] a page that failed to load frees a waiting Ingest button at once', async () => {
  tab()
  act(() => fake().emit('browser:update', { id: 'web_1', url: 'https://a.example/p', title: 'A' }))
  fireEvent.click(screen.getByRole('button', { name: 'Ingest page' }))
  expect(screen.getByRole('button', { name: 'Ingesting…' })).toBeDisabled()
  act(() => fake().emit('browser:update', { id: 'web_1', state: 'failed', failedUrl: 'https://b.example/x' }))
  expect(screen.queryByRole('button', { name: 'Ingesting…' })).toBeNull()
})

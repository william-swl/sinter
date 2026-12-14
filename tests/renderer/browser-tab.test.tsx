import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  act(() => fake().emit('browser:update', { id: 'web_1', notice: 'download' }))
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

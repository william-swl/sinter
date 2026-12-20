import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TabNode } from 'react-resizable-panels'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Kind } from '../../src/renderer/dock/layout'
import { setLanguage } from '../../src/renderer/i18n'
import { cacheLevel, CacheStatus } from '../../src/renderer/shell/CacheStatus'
import { useLearning } from '../../src/renderer/store/learning'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import type { CacheStats } from '../../src/shared/workspace'
import { fake } from './fake-sinter'

/** What the main process adds: every session and background call added together. */
const withSummary = (sessions: CacheStats['sessions'], background: CacheStats['background']): CacheStats => {
  const input = sessions.reduce((n, x) => n + x.input, 0) + background.reduce((n, x) => n + x.input, 0)
  const cacheRead = sessions.reduce((n, x) => n + x.cacheRead, 0) + background.reduce((n, x) => n + x.cacheRead, 0)
  return { sessions, background, summary: { input, cacheRead, savedTokens: Math.round(cacheRead * 0.9), hitRate: input ? cacheRead / input : null, turns: sessions.reduce((n, x) => n + x.turns, 0) + background.reduce((n, x) => n + x.calls, 0) } }
}
const stats: CacheStats = withSummary([
    { id: 'sess_a', title: 'Why KiH?', turns: 6, input: 1000, cacheRead: 840, last: 0.91, unrecorded: 0 },
    { id: 'sess_b', title: 'Old chat', turns: 3, input: 1000, cacheRead: 660, last: 0.7, unrecorded: 2 }
  ], [{ task: 'raw_router', calls: 12, input: 200, cacheRead: 154 }])
const chat = (id: string) => ({ id, data: 'chat' }) as unknown as TabNode<Kind>

describe('cache status', () => {
  beforeEach(async () => {
    await setLanguage('en')
    useLearning.setState({ active: chat('sess_a') })
    vi.mocked(fake().cacheStats).mockResolvedValue(stats)
  })

  it('[R-OBS-08] colours: green from 80%, amber from 50%, red below, and never before two recorded turns', () => {
    expect(cacheLevel(0.8, 2)).toBe('good')
    expect(cacheLevel(0.79, 2)).toBe('mid')
    expect(cacheLevel(0.5, 5)).toBe('mid')
    expect(cacheLevel(0.49, 5)).toBe('low')
    expect(cacheLevel(0, 1)).toBe('none')
    expect(cacheLevel(null, 0)).toBe('none')
  })

  it('[R-OBS-08] shows the active session’s overall hit and opens the details with every session and the background tasks', async () => {
    const user = userEvent.setup()
    render(<CacheStatus />)
    await waitFor(() => expect(screen.getByTestId('cache-value')).toHaveTextContent('84%'))
    expect(document.querySelector('[data-level]')).toHaveAttribute('data-level', 'good')
    await user.click(screen.getByRole('button', { name: /Cache/ }))
    const dialog = screen.getByRole('dialog', { name: 'Cache hit' })
    expect(within(dialog).getByText('Old chat')).toBeInTheDocument()
    expect(within(dialog).getByText('66%')).toBeInTheDocument()
    expect(within(dialog).getByText('raw_router')).toBeInTheDocument()
    expect(within(dialog).getByText('77%')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('[R-OBS-08] a session without recorded replies shows the whole workspace’s figure and says so in the details', async () => {
    useLearning.setState({ active: chat('sess_new') })
    const user = userEvent.setup()
    render(<CacheStatus />)
    await waitFor(() => expect(fake().cacheStats).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('cache-value')).toHaveTextContent('75%'))
    expect(screen.getByTestId('cache-saved')).toHaveTextContent('saves 1.5k')
    expect(screen.getByRole('button', { name: /Cache/ })).toHaveAttribute('title', 'Prompt-cache hit, whole workspace')
    await user.click(screen.getByRole('button', { name: /Cache/ }))
    expect(screen.getByText('No assistant reply yet in this session.')).toBeInTheDocument()
  })

  it('[R-OBS-08] refreshes when a session changes', async () => {
    render(<CacheStatus />)
    await waitFor(() => expect(screen.getByTestId('cache-value')).toHaveTextContent('84%'))
    vi.mocked(fake().cacheStats).mockResolvedValue(withSummary([{ ...stats.sessions[0]!, cacheRead: 300 }, stats.sessions[1]!], stats.background))
    await act(async () => fake().emit('session:changed', { id: 'sess_a' } as never))
    // The bar reads at most once per 1.5 s, so this one arrives a moment after the event.
    await waitFor(() => expect(screen.getByTestId('cache-value')).toHaveTextContent('30%'), { timeout: 3000 })
    expect(document.querySelector('[data-level]')).toHaveAttribute('data-level', 'low')
  })
})

it('[R-OBS-08] the details scroll inside the window instead of growing past it, however many sessions there are', async () => {
  const user = userEvent.setup()
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `sess_${i}`, title: `Session ${i}`, turns: 2, input: 100, cacheRead: 50, last: 0.5, unrecorded: 0 }))
  vi.mocked(fake().cacheStats).mockResolvedValue(withSummary(many, []))
  render(<CacheStatus />)
  await user.click(screen.getByRole('button', { name: /Cache/ }))
  const dialog = await screen.findByRole('dialog', { name: 'Cache hit' })
  expect(dialog.className).toContain('max-h-[70vh]')
  expect(dialog.className).toContain('overflow-y-auto')
  expect(within(dialog).getAllByTestId('cache-row').length).toBeGreaterThanOrEqual(40)
})

it('[R-OBS-08] the numbers follow background work too, read once per burst and at most every 1.5 s even while the details are closed; the details lead to the model settings', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<CacheStatus />)
    await vi.waitFor(() => expect(fake().cacheStats).toHaveBeenCalledTimes(1))
    vi.mocked(fake().cacheStats).mockResolvedValue(withSummary(stats.sessions, [{ task: 'raw_router', calls: 13, input: 300, cacheRead: 250 }]))
    await act(async () => {
      fake().emit('compiler:changed', { state: 'idle' })
      fake().emit('ingest:changed', [])
      fake().emit('session:changed', { id: 'sess_a' } as never)
      await vi.advanceTimersByTimeAsync(1600)
    })
    expect(fake().cacheStats).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: /Cache/ }))
    await vi.waitFor(() => expect(fake().cacheStats).toHaveBeenCalledTimes(3))
    await vi.waitFor(() => expect(screen.getByText('83%')).toBeInTheDocument())
    expect(screen.getByTestId('cache-summary')).toHaveTextContent('Whole workspace')
    fireEvent.click(screen.getByRole('button', { name: 'Adjust models and cache strategy' }))
    expect(useSettingsDialog.getState().open).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  } finally {
    useSettingsDialog.setState({ open: false })
    vi.useRealTimers()
  }
})

it('[R-OBS-08] scrolling inside the details does not move or close them, while the window scrolling the button out of sight does', async () => {
  render(<CacheStatus />)
  const button = screen.getByRole('button', { name: /Cache/ })
  fireEvent.click(button)
  const dialog = await screen.findByRole('dialog', { name: 'Cache hit' })
  const rect = vi.spyOn(button, 'getBoundingClientRect')
  rect.mockReturnValue({ top: -500, bottom: -480, left: 0, right: 10, width: 10, height: 20, x: 0, y: -500, toJSON: () => ({}) })
  fireEvent.scroll(dialog)
  expect(screen.getByRole('dialog', { name: 'Cache hit' })).toBeInTheDocument()
  fireEvent.scroll(document.body)
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

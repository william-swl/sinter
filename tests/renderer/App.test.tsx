import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { App } from '../../src/renderer/App'
import { setLanguage } from '../../src/renderer/i18n'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

async function findPane(id: 'left' | 'center' | 'right'): Promise<HTMLElement> {
  await screen.findByTestId('left-tree')
  return pane(id)
}

function pane(id: 'left' | 'center' | 'right'): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-pane="${id}"]`)
  if (!el) throw new Error(`Missing pane ${id}`)
  return el
}

describe('App shell', () => {
  beforeEach(async () => {
    await setLanguage('en')
    useWorkspace.setState({ ready: false, view: null, recent: [], providers: null, traceId: null })
    fake().state.view = sampleView({ invalid: [] })
  })

  it.each([
    ['en', 'Knowledge base', 'Queue', 'Queue is empty'],
    ['zh', '知识库', '问题队列', '当前队列为空']
  ] as const)('renders the three panes in %s', async (lang, vault, queue, empty) => {
    await setLanguage(lang)
    render(<App />)
    expect(await within(await findPane('left')).findByText(vault)).toBeInTheDocument()
    expect(within(pane('right')).getByRole('tab', { name: new RegExp(queue) })).toHaveAttribute('aria-selected', 'true')
    expect(within(pane('right')).getByText(empty)).toBeInTheDocument()
    expect(pane('center')).toBeInTheDocument()
    expect(await screen.findByTestId('app-version')).toHaveTextContent('v0.0.1')
  })

  it.each(['dark', 'light'] as const)('renders in the %s theme', async (theme) => {
    localStorage.setItem('sinter.theme', theme)
    render(<App />)
    expect(document.documentElement.dataset.theme).toBe(theme)
    expect(within(await findPane('left')).getByText('Knowledge base')).toBeInTheDocument()
  })

  it('switches language from the top bar', async () => {
    const user = userEvent.setup()
    render(<App />)
    await findPane('left')
    await user.click(screen.getByRole('button', { name: /EN \/ 中/ }))
    expect(within(pane('left')).getByText('知识库')).toBeInTheDocument()
    expect(localStorage.getItem('sinter.lang')).toBe('zh')
  })

  it('toggles the theme from the top bar', async () => {
    const user = userEvent.setup()
    render(<App />)
    expect(document.documentElement.dataset.theme).toBe('dark')
    await user.click(screen.getByRole('button', { name: /Switch Theme/ }))
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('switches right pane segments', async () => {
    const user = userEvent.setup()
    render(<App />)
    const right = within(await findPane('right'))
    await user.click(right.getByRole('tab', { name: 'Graph' }))
    expect(right.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true')
    // The queue stays mounted (so its draft survives) but is hidden.
    expect(right.getByText('Queue is empty')).not.toBeVisible()
    fireEvent.keyDown(right.getByRole('tab', { name: 'Graph' }), { key: 'ArrowRight' })
    expect(right.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
  })

  it.each([
    ['1', 'left'],
    ['2', 'center'],
    ['3', 'right']
  ] as const)('Cmd+%s focuses the %s pane', async (key, id) => {
    render(<App />)
    await findPane(id)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true }))
    })
    expect(document.activeElement).toBe(pane(id))
    expect(pane(id)).toHaveAttribute('data-focused', 'true')
  })
})

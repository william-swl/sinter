import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { App } from '../../src/renderer/App'
import { setLanguage } from '../../src/renderer/i18n'

function pane(id: 'left' | 'center' | 'right'): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-pane="${id}"]`)
  if (!el) throw new Error(`Missing pane ${id}`)
  return el
}

describe('App shell', () => {
  beforeEach(async () => {
    await setLanguage('en')
  })

  it.each([
    ['en', 'Local Vault', 'Queue', 'Queue is empty'],
    ['zh', '本地知识库', '问题队列', '当前队列为空']
  ] as const)('renders the three panes in %s', async (lang, vault, queue, empty) => {
    await setLanguage(lang)
    render(<App />)
    expect(within(pane('left')).getByText(vault)).toBeInTheDocument()
    expect(within(pane('right')).getByRole('tab', { name: new RegExp(queue) })).toHaveAttribute('aria-selected', 'true')
    expect(within(pane('right')).getByText(empty)).toBeInTheDocument()
    expect(pane('center')).toBeInTheDocument()
    expect(await screen.findByTestId('app-version')).toHaveTextContent('v0.0.1')
  })

  it.each(['dark', 'light'] as const)('renders in the %s theme', (theme) => {
    localStorage.setItem('sinter.theme', theme)
    render(<App />)
    expect(document.documentElement.dataset.theme).toBe(theme)
    expect(within(pane('left')).getByText('Local Vault')).toBeInTheDocument()
  })

  it('switches language from the top bar', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'EN' }))
    expect(within(pane('left')).getByText('本地知识库')).toBeInTheDocument()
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
    const right = within(pane('right'))
    await user.click(right.getByRole('tab', { name: 'Graph' }))
    expect(right.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true')
    expect(right.queryByText('Queue is empty')).not.toBeInTheDocument()
  })

  it.each([
    ['1', 'left'],
    ['2', 'center'],
    ['3', 'right']
  ] as const)('Cmd+%s focuses the %s pane', (key, id) => {
    render(<App />)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true }))
    })
    expect(document.activeElement).toBe(pane(id))
    expect(pane(id)).toHaveAttribute('data-focused', 'true')
  })
})

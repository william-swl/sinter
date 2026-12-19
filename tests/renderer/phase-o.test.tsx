import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import * as excerpts from '../../src/renderer/chat/excerpts'
import { markCitations } from '../../src/renderer/chat/RichText'
import { setLanguage } from '../../src/renderer/i18n'
import { LinksView } from '../../src/renderer/source/LinksView'
import { useToasts } from '../../src/renderer/store/toasts'
import { moveInMenu } from '../../src/renderer/ui/menu'
import { fake } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
})

it('[R-DESK-14] the arrow keys inside a drop-down in a menu belong to the drop-down, not to the menu', () => {
  document.body.innerHTML = '<div role="menu"><select><option>a</option></select><button role="menuitem">One</button><button role="menuitem">Two</button></div>'
  const menu = document.querySelector<HTMLElement>('[role=menu]')!
  const select = menu.querySelector('select')!
  const key = (target: HTMLElement) => ({ key: 'ArrowDown', target, preventDefault: vi.fn() }) as never
  expect(moveInMenu(key(select), menu)).toBe(false)
  menu.querySelector<HTMLElement>('[role=menuitem]')!.focus()
  expect(moveInMenu(key(menu.querySelector('button')!), menu)).toBe(true)
})

it('[R-CTX-10] a display formula is left as written, and the cache of another workspace is not joined by a read still on its way', () => {
  const formula = '$$\nx = [^raw/a.md#c1]\n$$\nafter [^raw/a.md#c1]'
  const marked = markCitations(formula)
  expect(marked.anchors).toEqual(['[^raw/a.md#c1]'])
  expect(marked.text.split('\n').slice(0, 3).join('\n')).toBe('$$\nx = [^raw/a.md#c1]\n$$')
  const before = excerpts.inflight
  excerpts.clearCitationExcerptCache()
  expect(excerpts.inflight).not.toBe(before)
})

it('[R-SRC-05] a links view opened while a fetch is running shows what is already known, and a Shift range beyond the limit says so', async () => {
  const links = Array.from({ length: 25 }, (_, i) => ({ url: `https://a.example/${i}`, kind: 'web' as const, places: [] }))
  vi.mocked(fake().sources.links).mockResolvedValue(links)
  vi.mocked(fake().sources.linkResults).mockResolvedValue([{ url: 'https://a.example/0', state: 'done', saved: 'raw/a-0.html' }])
  render(<LinksView file="raw/report.md" />)
  await screen.findAllByTestId('link-row')
  await waitFor(() => expect(screen.getAllByTestId('link-state')[0]).toHaveTextContent('Readable · saved to raw/'))
  fireEvent.click(screen.getByLabelText('https://a.example/1'))
  await act(async () => {})
  fireEvent.click(screen.getByLabelText('https://a.example/24'), { shiftKey: true })
  await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.title === 'You can select at most 20 links at once.')).toBe(true))
})

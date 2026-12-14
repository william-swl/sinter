import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findRanges, useFind, useFindHighlight } from '../../src/renderer/ui/highlight'

function Page({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null)
  useFindHighlight(ref, true, [text])
  return (
    <article ref={ref}>
      <p>{text}</p>
    </article>
  )
}

const set = vi.fn()
const del = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  set.mockClear()
  del.mockClear()
  ;(globalThis as unknown as { CSS: unknown }).CSS = { highlights: { set, delete: del } }
  ;(globalThis as unknown as { Highlight: unknown }).Highlight = class {
    ranges: Range[]
    constructor(...r: Range[]) {
      this.ranges = r
    }
  }
  Element.prototype.scrollIntoView = vi.fn()
  useFind.setState({ term: '', nonce: 0 })
})
afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as unknown as { CSS?: unknown }).CSS
})

it('[R-DESK-17] finds every match of a word in a page, ignoring case', () => {
  const host = document.createElement('div')
  host.innerHTML = '<p>Mispairing here, <b>MISPAIRING</b> there</p>'
  expect(findRanges(host, 'mispairing').map((r) => r.toString())).toEqual(['Mispairing', 'MISPAIRING'])
  expect(findRanges(host, '')).toEqual([])
})

it('[R-DESK-17] a page opened from a body match marks the word, scrolls to it, and lets the mark go after a few seconds', () => {
  render(<Page text="The mispairing rate rises" />)
  expect(set).not.toHaveBeenCalled()
  act(() => useFind.getState().set('mispairing'))
  expect(set).toHaveBeenCalledWith('find-hit', expect.objectContaining({ ranges: [expect.anything()] }))
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  expect(screen.getByRole('article')).toBeInTheDocument()
  act(() => void vi.advanceTimersByTime(4100))
  expect(del).toHaveBeenCalledWith('find-hit')
  expect(useFind.getState().term).toBe('')
})

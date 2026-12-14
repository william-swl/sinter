import { useEffect, type RefObject } from 'react'
import { create } from 'zustand'

/** R-DESK-17: the word a body-search result was found by; the page it opens marks it and scrolls to it. */
export const useFind = create<{ term: string; targetId: string; nonce: number; set(term: string, targetId?: string): void; clear(): void }>((set) => ({
  term: '',
  targetId: '',
  nonce: 0,
  set: (term, targetId = '') => set((s) => ({ term, targetId, nonce: s.nonce + 1 })),
  clear: () => set({ term: '', targetId: '' })
}))

const NAME = 'find-hit'
const SHOW_MS = 4000

type HighlightRegistry = { set(name: string, highlight: unknown): void; delete(name: string): void }
const registry = (): HighlightRegistry | null => (typeof CSS !== 'undefined' ? ((CSS as unknown as { highlights?: HighlightRegistry }).highlights ?? null) : null)

/** Every range in `root` whose text matches `term` (case-insensitive), in document order. */
export function findRanges(root: Node, term: string): Range[] {
  const needle = term.toLowerCase()
  const ranges: Range[] = []
  if (!needle) return ranges
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? '').toLowerCase()
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      ranges.push(range)
    }
  }
  return ranges
}

/**
 * R-DESK-17: while `ready`, mark the pending search word inside `ref` with the `find-hit` highlight, scroll the first match
 * into view, and let the mark fade after a few seconds. Does nothing where the browser has no custom highlights.
 */
export function useFindHighlight(ref: RefObject<HTMLElement | null>, ready: boolean, deps: unknown[] = [], id = ''): void {
  const { term, targetId, nonce } = useFind()
  // R-DESK-17: with several tabs open side by side only the one the result was opened in marks and scrolls.
  const mine = !targetId || targetId === id
  useEffect(() => {
    const reg = registry()
    const root = ref.current
    if (!reg || !root || !ready || !term || !mine) return
    const ranges = findRanges(root, term)
    if (!ranges.length) return
    const Highlight = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (!Highlight) return
    reg.set(NAME, new Highlight(...ranges))
    const target = ranges[0]!.startContainer.parentElement
    target?.scrollIntoView?.({ block: 'center' })
    const timer = setTimeout(() => {
      reg.delete(NAME)
      useFind.getState().clear()
    }, SHOW_MS)
    return () => {
      clearTimeout(timer)
      reg.delete(NAME)
    }
    // `deps` is what makes the page's content count as changed (a loaded note, a new message).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ready, term, mine, nonce, ...deps])
}

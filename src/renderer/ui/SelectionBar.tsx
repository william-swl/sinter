import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { isMod } from '../../shared/shortcuts'

export interface BarAction {
  key: string
  label: string
  icon: LucideIcon
  /** Runs with the selected text; resolves `false` when the action failed, so the selection is kept for another try. */
  run: (text: string) => Promise<boolean | void> | boolean | void
  /** A shortcut that runs this action on the current selection. */
  shortcut?: { key: string; label: string }
}

/**
 * A compact horizontal toolbar over selected text inside `region` (a CSS selector for the elements whose text counts) within `scrollRef`.
 * It follows the selection, stays inside the window, and goes away on Escape, on scrolling, or when the selection ends.
 */
export function SelectionBar({ scrollRef, region, actions }: { scrollRef: React.RefObject<HTMLElement | null>; region: string; actions: BarAction[] }) {
  const [pos, setPos] = useState<{ x: number; y: number; text: string; below: boolean } | null>(null)
  const runRef = useRef<(action: BarAction, text: string) => Promise<void>>(async () => {})
  // The listeners are attached once and reach the current actions through a ref.
  const current = useRef(actions)
  useEffect(() => {
    current.current = actions
  })
  useEffect(() => {
    const selectedText = () => {
      const sel = window.getSelection()
      const text = sel?.toString().trim() ?? ''
      if (!sel || !text || !sel.anchorNode || !sel.focusNode || !scrollRef.current?.contains(sel.anchorNode) || !scrollRef.current.contains(sel.focusNode)) return null
      // Both ends of the selection must be inside the region: a drag that starts in the text and ends in a button or the margin is not a quote.
      const inside = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement)?.closest(region)
      return inside(sel.anchorNode) && inside(sel.focusNode) ? { sel, text } : null
    }
    const onUp = () => {
      const hit = selectedText()
      if (!hit) return setPos(null)
      const rect = hit.sel.getRangeAt(0).getBoundingClientRect()
      const x = Math.min(Math.max(rect.left + rect.width / 2, 170), Math.max(170, window.innerWidth - 170))
      const below = rect.top < 72
      setPos({ x, y: below ? rect.bottom : rect.top, text: hit.text, below })
    }
    const onKey = (e: KeyboardEvent) => {
      // A key another layer (a dialog, a menu, an input method) already took is not for the bar.
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') return setPos(null)
      if (!isMod(e)) return
      // Behind an open dialog the selection is not what the shortcut would act on.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const action = current.current.find((a) => a.shortcut && a.shortcut.key === e.key.toLowerCase())
      const hit = action && selectedText()
      if (!action || !hit) return
      e.preventDefault()
      void run(action, hit.text)
    }
    // Any scrolling inside the container moves the text away from the bar — caught at the document, so a container that mounts later is covered too.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && scrollRef.current?.contains(e.target)) setPos(null)
    }
    const onResize = () => setPos(null)
    // A selection made with the keyboard (Shift+arrows) gets the bar too, a moment after the last key.
    let pending: ReturnType<typeof setTimeout> | undefined
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.shiftKey && !/^(Arrow|Home|End|Page)/.test(e.key)) return
      clearTimeout(pending)
      pending = setTimeout(onUp, 150)
    }
    const run = async (action: BarAction, text: string) => {
      const ok = await action.run(text)
      // The selection is only cleared once the action really worked; a failure leaves it to try again.
      if (ok === false) return
      window.getSelection()?.removeAllRanges()
      setPos(null)
    }
    runRef.current = run
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      clearTimeout(pending)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', onResize)
    }
  }, [scrollRef, region])
  // The bar's real size is measured, and it is nudged back inside the window on every side.
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el || !pos) return
    const y = pos.y + (pos.below ? 6 : -6)
    el.style.left = pos.x + 'px'
    el.style.top = y + 'px'
    const r = el.getBoundingClientRect()
    const dx = r.left < 8 ? 8 - r.left : r.right > window.innerWidth - 8 ? window.innerWidth - 8 - r.right : 0
    const dy = r.top < 8 ? 8 - r.top : r.bottom > window.innerHeight - 8 ? window.innerHeight - 8 - r.bottom : 0
    el.style.left = pos.x + dx + 'px'
    el.style.top = y + dy + 'px'
  }, [pos])

  if (!pos) return null
  return (
    <div
      ref={bar}
      role="toolbar"
      className={`fixed z-50 -translate-x-1/2 ${pos.below ? '' : '-translate-y-full'}`}
      style={{ left: pos.x, top: pos.below ? pos.y + 6 : pos.y - 6 }}
    >
      <div className="flex items-center gap-0.5 p-1 rounded-xl soft-modal border border-line-accent animate-modal">
      {actions.map((a) => (
        <button
          key={a.key}
          type="button"
          className="flex items-center gap-1.5 px-2 h-7 rounded-lg text-dense font-medium text-fg hover:bg-[var(--bg-hover)] hover:text-accent-soft whitespace-nowrap"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void runRef.current(a, pos.text)}
        >
          <a.icon className="w-3 h-3 text-accent-fg" />
          {a.label}
          {a.shortcut && <span className="kbd">{a.shortcut.label}</span>}
        </button>
      ))}
      </div>
    </div>
  )
}

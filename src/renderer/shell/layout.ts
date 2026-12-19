import { isMod } from '../../shared/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { usePanelRef, type PanelImperativeHandle } from 'react-resizable-panels'

export type PaneId = 'left' | 'center' | 'right'
export type SidePaneId = Exclude<PaneId, 'center'>

/** Below the prototype's `lg` breakpoint both side panes collapse so the center keeps its room. */
export const NARROW_QUERY = '(max-width: 1023px)'

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
}

/** `active`: the panel group is mounted (a workspace is open). */
export function useShellLayout(active = true) {
  const leftRef = usePanelRef()
  const rightRef = usePanelRef()
  const refs = useMemo<Record<SidePaneId, RefObject<PanelImperativeHandle | null>>>(
    () => ({ left: leftRef, right: rightRef }),
    [leftRef, rightRef]
  )
  const [collapsed, setCollapsed] = useState<Record<SidePaneId, boolean>>({ left: false, right: false })
  const narrow = useMediaQuery(NARROW_QUERY)
  const wasNarrow = useRef<boolean | null>(null)
  /** Which side panes were folded away before the window got narrow, so widening it brings back only the others. */
  const folded = useRef<Record<SidePaneId, boolean>>({ left: false, right: false })

  // Collapse on entering the narrow range, restore on leaving it; manual toggles in between are kept.
  useEffect(() => {
    if (!active) {
      wasNarrow.current = null
      return
    }
    if (wasNarrow.current === narrow) return
    const first = wasNarrow.current === null
    wasNarrow.current = narrow
    if (first && !narrow) return
    for (const pane of ['left', 'right'] as const) {
      const ref = refs[pane].current
      if (narrow) {
        folded.current[pane] = ref?.isCollapsed() ?? false
        ref?.collapse()
      } else if (!folded.current[pane]) ref?.expand()
    }
  }, [narrow, refs, active])

  const syncCollapsed = useCallback((pane: SidePaneId) => {
    const isCollapsed = refs[pane].current?.isCollapsed() ?? false
    setCollapsed((prev) => (prev[pane] === isCollapsed ? prev : { ...prev, [pane]: isCollapsed }))
  }, [refs])

  const toggle = useCallback((pane: SidePaneId) => {
    const ref = refs[pane].current
    if (!ref) return
    if (ref.isCollapsed()) ref.expand()
    else ref.collapse()
  }, [refs])

  const expand = useCallback((pane: SidePaneId) => {
    if (refs[pane].current?.isCollapsed()) refs[pane].current?.expand()
  }, [refs])

  return { leftRef, rightRef, collapsed, narrow, syncCollapsed, toggle, expand }
}

const PANE_KEYS: Record<string, PaneId> = { '1': 'left', '2': 'center', '3': 'right' }

/** Cmd+1 / 2 / 3 move focus to the left / center / right pane; Cmd+B and Cmd+\ fold the left one away and back, Cmd+Shift+B the right one. */
export function usePaneShortcuts(onFocusPane: (pane: PaneId) => void, onToggleLeft?: () => void, onToggleRight?: () => void): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (!isMod(e) || e.altKey) return
      if (!e.shiftKey && e.key.toLowerCase() === 'b' && e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,[contenteditable="true"]'))) return
      // ⌘⇧B folds the right pane the way ⌘B folds the left one.
      if (e.shiftKey) {
        if (e.key.toLowerCase() === 'b' && onToggleRight) {
          e.preventDefault()
          onToggleRight()
        }
        return
      }
      if ((e.key.toLowerCase() === 'b' || e.key === '\\') && onToggleLeft) {
        e.preventDefault()
        return onToggleLeft()
      }
      const pane = PANE_KEYS[e.key]
      if (!pane) return
      e.preventDefault()
      onFocusPane(pane)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onFocusPane, onToggleLeft, onToggleRight])
}

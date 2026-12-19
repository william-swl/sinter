import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

const ITEMS = '[role=menuitem]:not(:disabled),[role=menuitemradio]:not(:disabled),[role=menuitemcheckbox]:not(:disabled)'

/** ↑ ↓ Home End move the focus between the entries of a menu; true when the key was one of them. */
export function moveInMenu(e: ReactKeyboardEvent, menu: HTMLElement | null): boolean {
  // A drop-down or a text box inside the menu keeps its own arrow keys.
  if (e.target instanceof HTMLElement && ['SELECT', 'INPUT', 'TEXTAREA'].includes(e.target.tagName)) return false
  if (!menu || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return false
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)]
  if (!items.length) return false
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
  items[next]!.focus()
  return true
}

/** A callback ref (one stable function): when the menu appears, its first entry takes the focus. */
const focusFirstItem = (menu: HTMLElement | null) => menu?.querySelector<HTMLElement>(ITEMS)?.focus()

/**
 * The props every popup menu shares. The first entry takes the focus when the menu opens, the arrow keys move between
 * entries, Tab leaves (and closes it), and Escape closes it and gives the focus back to the button that opened it
 * (the `aria-haspopup="menu"` button next to the menu) — without that Escape also closing whatever the menu sits in.
 */
export function menuProps(close: () => void) {
  return {
    ref: focusFirstItem,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      const menu = e.currentTarget
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
        e.stopPropagation()
        const opener = menu.parentElement?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
        close()
        opener?.focus()
      } else if (e.key === 'Tab') close()
      else moveInMenu(e, menu)
    }
  }
}

/** For an inline "are you sure?" area: Escape backs out of it, and only it. */
export const onEscape = (cancel: () => void) => (e: ReactKeyboardEvent) => {
  if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
  e.preventDefault()
  e.stopPropagation()
  cancel()
}

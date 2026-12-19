import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** R-DESK-08: the open dialogs, last one on top. Only the top one answers Escape. */
const stack: symbol[] = []

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Whether the element can take focus right now: not hidden, not `display: none` itself or in any ancestor up to the dialog, not `visibility: hidden`. */
function shown(el: HTMLElement, root: HTMLElement | null): boolean {
  if (getComputedStyle(el).visibility === 'hidden') return false
  for (let n: HTMLElement | null = el; n && n !== root?.parentElement; n = n.parentElement) if (n.hidden || getComputedStyle(n).display === 'none') return false
  return true
}

/**
 * R-DESK-08: the one dialog shell. A dimmed backdrop, `.soft-modal`, a header with the title and a close button.
 * Escape and a click on the backdrop close it; with `onConfirm`, Enter (outside text boxes) confirms.
 */
export function Modal({
  title,
  subtitle,
  onClose,
  onConfirm,
  width = 'w-[560px]',
  label,
  testId,
  children
}: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  onConfirm?: () => void
  width?: string
  label?: string
  testId?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLElement>(null)
  const [from] = useState(() => document.activeElement as HTMLElement | null)
  const token = useRef(Symbol('modal'))
  // The dialog takes focus when it opens (unless a field inside already has it) and hands it back to what opened it.
  useEffect(() => {
    const id = token.current
    stack.push(id)
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
    return () => {
      const top = stack.at(-1) === id
      stack.splice(stack.indexOf(id), 1)
      if (!top) return
      if (from?.isConnected && from !== document.body) from.focus()
      else if (stack.length) Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')).at(-1)?.focus()
    }
  }, [from])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Focus that has left the dialog (clicked on the backdrop, or on nothing) comes back in with Tab instead of walking the page behind.
      if (e.key === 'Tab' && stack.at(-1) === token.current && dialog.current && !dialog.current.contains(document.activeElement)) {
        e.preventDefault()
        const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => shown(el, dialog.current))
        return void (e.shiftKey ? items.at(-1) : items[0] ?? dialog.current)?.focus()
      }
      if (e.key === 'Escape') {
        // A control inside (a combobox list, a tag box) that used the key to close itself has already said so.
        if (e.defaultPrevented || stack.at(-1) !== token.current || e.isComposing) return
        e.stopImmediatePropagation()
        return onClose()
      }
      if (e.key === 'Enter' && stack.at(-1) !== token.current) return
      if (e.key !== 'Enter' || !onConfirm || e.isComposing) return
      // Enter inside a text box or on a button keeps its own meaning.
      const target = e.target as HTMLElement | null
      if (e.defaultPrevented || (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select,button,a,[contenteditable="true"],[role="combobox"],[role="option"],[role="menuitem"],[role="tab"],[role="switch"]')))) return
      e.preventDefault()
      onConfirm()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, onConfirm])
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-4 bg-[var(--backdrop)]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <section
        ref={dialog}
        tabIndex={-1}
        onKeyDown={(e) => {
          // Tab and Shift+Tab go round inside the dialog.
          if (stack.at(-1) !== token.current || e.key !== 'Tab') return
          const items = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => shown(el, dialog.current))
          if (!items.length) return e.preventDefault()
          const first = items[0]!
          const last = items.at(-1)!
          if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === 'string' ? title : undefined)}
        data-testid={testId}
        className={`${width} max-w-[94vw] max-h-[88vh] flex flex-col overflow-hidden soft-modal outline-none animate-modal border border-line p-4 text-ui`}
      >
        <div className="flex items-start justify-between gap-3 mb-3 shrink-0">
          <div className="min-w-0">
            <h2 className="m-0 text-title font-semibold text-fg">{title}</h2>
            {subtitle && <p className="m-0 mt-0.5 text-meta text-fg-3">{subtitle}</p>}
          </div>
          <button type="button" className="l-btn l-btn-sm" aria-label={t('desk.close')} onClick={onClose}>
            ×
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
      </section>
    </div>
  )
}

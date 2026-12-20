import { createPortal } from 'react-dom'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export interface Option {
  value: string
  label: string
}

/**
 * A searchable multi-select: chips for what is chosen, a filtered list to add from. ↑ ↓ Home End move through the list, Enter toggles the one
 * in focus, Esc or a click outside closes it. The list opens upward when there is no room below, and nothing works while `disabled`.
 */
export function Combobox({ options, value, onChange, placeholder, label, disabled, missingTip, fallbackLabel }: { options: Option[]; value: string[]; onChange: (next: string[]) => void; placeholder?: string; label: string; disabled?: boolean; /** What a chosen value that is no longer among the options is called; such chips are struck through and flagged. */ missingTip?: string; /** How a chosen value that is not among the options is written. */ fallbackLabel?: (value: string) => string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [position, setPosition] = useState<React.CSSProperties>({})
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const listId = useId()
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  // Opens upward when the room below the box cannot hold the list.
  useLayoutEffect(() => {
    if (!open || !box.current) return
    const anchor = box.current
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      // The box scrolled out of sight: the list goes with it.
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) return setOpen(false)
      const below = window.innerHeight - rect.bottom
      const width = Math.min(rect.width, window.innerWidth - 8)
      const left = Math.max(4, Math.min(rect.left, window.innerWidth - width - 4))
      const up = below < 220 && rect.top > below
      setPosition({ left, width, maxHeight: Math.max(0, Math.min(192, (up ? rect.top : below) - 8)),
        ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, value.length])
  const label_of = (v: string) => options.find((o) => o.value === v)?.label ?? fallbackLabel?.(v) ?? v
  const q = query.trim().toLowerCase()
  const shown = options.filter((o) => !q || o.label.toLowerCase().includes(q))
  const at = Math.min(active, Math.max(0, shown.length - 1))
  useEffect(() => {
    document.getElementById(`${listId}-${at}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [at, open, listId])
  const toggle = (v: string) => {
    if (disabled) return
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  }
  return (
    <div ref={box} className={`relative ${disabled ? 'opacity-45 pointer-events-none' : ''}`} aria-disabled={disabled || undefined}>
      <div className="l-input flex flex-wrap items-center gap-1 min-h-[30px]" onClick={() => {
        if (disabled) return
        // A click anywhere in the box (not only on the text field) puts the caret in the field.
        field.current?.focus()
        setOpen(true)
      }}>
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 max-w-full px-1.5 h-5 rounded bg-ink/10 text-meta">
            <span className={`truncate ${missingTip && !options.some((o) => o.value === v) ? 'line-through text-fg-3' : ''}`}>{label_of(v)}</span>
            {missingTip && !options.some((o) => o.value === v) && (
              <span className="text-danger" title={missingTip} data-testid="chip-missing">
                ⚠
              </span>
            )}
            <button type="button" aria-label={`${t('desk.comboRemove')} ${label_of(v)}`} className="text-fg-3 hover:text-fg" disabled={disabled} onClick={(e) => (e.stopPropagation(), toggle(v))}>
              ×
            </button>
          </span>
        ))}
        <input
          ref={field}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && shown.length ? `${listId}-${at}` : undefined}
          className="flex-1 min-w-[80px] bg-transparent outline-none text-ui"
          placeholder={value.length ? '' : placeholder}
          value={query}
          disabled={disabled}
          onBlur={() => setOpen(false)}
          onFocus={() => !disabled && setOpen(true)}
          onChange={(e) => (setQuery(e.target.value), setOpen(true), setActive(0))}
          onKeyDown={(e) => {
            if (disabled || e.nativeEvent.isComposing) return
            if (e.key === 'Escape' && open) {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!open) return setOpen(true)
              if (shown.length) setActive((at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length)
            } else if (e.key === 'Home' && open && shown.length) {
              e.preventDefault()
              setActive(0)
            } else if (e.key === 'End' && open && shown.length) {
              e.preventDefault()
              setActive(shown.length - 1)
            } else if (e.key === 'Backspace' && !query && value.length) onChange(value.slice(0, -1))
            else if (e.key === 'Enter' && shown[at] && open) {
              e.preventDefault()
              toggle(shown[at]!.value)
              setQuery('')
            }
          }}
        />
      </div>
      {open && !disabled && createPortal(
        <ul ref={list} id={listId} role="listbox" aria-multiselectable onMouseDown={(e) => e.preventDefault()} style={position} className="fixed z-[60] overflow-y-auto p-1 rounded-md border border-line bg-[var(--bg-toast)] shadow-[var(--shadow-toast)] m-0 list-none">
          {shown.length === 0 && <li className="px-2 py-1 text-meta text-fg-3">{t('desk.comboEmpty')}</li>}
          {shown.map((o, i) => (
            <li key={o.value} id={`${listId}-${i}`} role="option" aria-selected={value.includes(o.value)}>
              <button type="button" tabIndex={-1} onMouseDown={e => e.preventDefault()} className={`l-row w-full text-left ${i === at ? 'bg-[var(--bg-selected)]' : ''}`} onMouseMove={() => i !== at && setActive(i)} onClick={() => (toggle(o.value), setQuery(''))}>
                <span aria-hidden className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ${value.includes(o.value) ? 'border-accent bg-accent text-white' : 'border-line'}`}>
                  {value.includes(o.value) && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                </span>
                <span className="truncate">{o.label}</span>
              </button>
            </li>
          ))}
        </ul>, document.body
      )}
    </div>
  )
}

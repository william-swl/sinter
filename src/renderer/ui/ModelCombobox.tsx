import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

type InputExtras = Record<`data-${string}`, string>

/**
 * R-PROV-23: single-select, searchable list. Opening it always shows the whole list; only typing filters it. Any text may be typed, listed or not.
 * `onChange` follows every keystroke and pick; `onCommit` runs on Enter, on a pick and on leaving the box.
 */
export function ModelCombobox({
  value,
  options,
  placeholder,
  ariaLabel,
  invalid,
  inputProps,
  refreshing,
  onChange,
  onCommit,
  onBlurEmpty,
  onRefresh
}: {
  value: string
  options: string[]
  placeholder?: string
  ariaLabel: string
  invalid?: boolean
  inputProps?: InputExtras
  refreshing?: boolean
  onChange: (text: string) => void
  onCommit: () => void
  /** Called when the box is left empty, so the caller can restore the last good text. */
  onBlurEmpty?: () => string
  onRefresh?: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(value)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [at, setAt] = useState(-1)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const needle = text.trim().toLowerCase()
  const shown = typed && needle ? options.filter((o) => o.toLowerCase().includes(needle)) : options
  const close = () => (setOpen(false), setTyped(false), setAt(-1))
  // The highlighted entry of a long list stays in view as the arrow keys move it.
  useEffect(() => {
    if (open && at >= 0) document.getElementById(`${id}-${at}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, at, id])
  const pick = (v: string) => {
    setText(v)
    onChange(v)
    close()
    onCommit()
  }
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close() }}>
      <div className="flex gap-1">
        <input
          ref={input}
          {...inputProps}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          className="l-input !mt-0 flex-1 min-w-0"
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value)
            setTyped(true)
            setOpen(true)
            setAt(-1)
            onChange(e.target.value)
          }}
          onBlur={(e) => {
            if (!e.currentTarget.value.trim() && onBlurEmpty) setText(onBlurEmpty())
            onCommit()
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!open) return setOpen(true)
              if (!shown.length) return
              // From nothing highlighted, Down goes to the first entry and Up to the last.
              setAt((a) => (e.key === 'ArrowDown' ? (a + 1) % shown.length : a <= 0 ? shown.length - 1 : a - 1))
            } else if (e.key === 'Enter') {
              // Inside a form, Enter picks or commits; it does not also submit the form.
              e.preventDefault()
              if (open && at >= 0 && shown[at]) pick(shown[at])
              else {
                close()
                onCommit()
              }
            } else if (e.key === 'Escape' && open) {
              // Closing the list must not close the dialog around it: the dialog leaves a key that was already used alone.
              e.preventDefault()
              close()
            }
          }}
        />
        <button type="button" className="l-btn l-btn-subtle px-1.5" tabIndex={-1} aria-label={t('settings.modelList')} onMouseDown={(e) => e.preventDefault()} onClick={() => (open ? close() : (setOpen(true), input.current?.focus()))}>
          ▾
        </button>
        {onRefresh && (
          <button type="button" className="l-btn l-btn-subtle px-1.5" aria-label={t('settings.refreshModels')} aria-busy={refreshing} disabled={refreshing} onMouseDown={(e) => e.preventDefault()} onClick={onRefresh}>
            ↻
          </button>
        )}
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-30 left-0 right-0 mt-1 max-h-56 overflow-auto rounded-lg border border-line-subtle bg-elevated shadow-lg p-1 m-0 list-none" onMouseDown={(e) => e.preventDefault()}>
          {shown.length === 0 && <li className="px-2 py-1 text-xs text-fg-3">{options.length ? t('settings.modelNoMatch') : t('settings.modelEmptyList')}</li>}
          {shown.map((o, i) => (
            <li key={o} id={`${id}-${i}`} role="option" aria-selected={o === text} data-active={i === at || undefined} className="px-2 py-1 rounded text-xs font-mono-num cursor-pointer text-fg-body hover:bg-accent/10 data-[active]:bg-accent/15" onClick={() => pick(o)}>
              {o}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

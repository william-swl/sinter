import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A list of short tags: Enter, a comma or leaving the box adds what was typed, × or Backspace on an empty box removes one.
 * `onChange` may answer `false` (a save that failed); the typed text is then kept for another try.
 */
export function TagInput({ value, onChange, label, placeholder }: { value: string[]; onChange: (next: string[]) => Promise<boolean | void> | boolean | void; label: string; placeholder?: string }) {
  const { t } = useTranslation()
  const [buffer, setBuffer] = useState('')
  const add = async (raw: string) => {
    const tag = raw.trim()
    if (!tag) return
    if (value.includes(tag)) return setBuffer('')
    if ((await onChange([...value, tag])) !== false) setBuffer('')
  }
  return (
    <div className="l-input !mt-0 flex flex-wrap items-center gap-1 min-h-[30px]">
      {value.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-1 px-1.5 h-5 rounded bg-ink/10 text-meta">
          {tag}
          <button type="button" className="text-fg-3 hover:text-fg" aria-label={`${t('desk.comboRemove')} ${tag}`} onClick={() => void onChange(value.filter((x) => x !== tag))}>
            ×
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        className="flex-1 min-w-[70px] bg-transparent outline-none text-ui"
        placeholder={value.length ? '' : placeholder}
        value={buffer}
        onChange={(e) => {
          const text = e.target.value
          if (/[,，]$/.test(text)) void add(text.slice(0, -1))
          else setBuffer(text)
        }}
        onBlur={() => void add(buffer)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void add(buffer)
          } else if (e.key === 'Backspace' && !buffer && value.length) void onChange(value.slice(0, -1))
          else if (e.key === 'Escape' && buffer) {
            setBuffer('')
            e.stopPropagation()
          }
        }}
      />
    </div>
  )
}

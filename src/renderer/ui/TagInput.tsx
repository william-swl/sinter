import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'

/**
 * A list of short tags: Enter, a comma (also pasted, in either script) or leaving the box adds what was typed, × or Backspace on an empty box removes one.
 * A tag that is already there (whatever its case) lights up instead of being added again. `onChange` may answer `false` (a save that failed);
 * the typed text is then kept for another try.
 */
export function TagInput({ value, onChange, label, placeholder }: { value: string[]; onChange: (next: string[]) => Promise<boolean | void> | boolean | void; label: string; placeholder?: string }) {
  const { t } = useTranslation()
  const [buffer, setBuffer] = useState('')
  const [flash, setFlash] = useState<string | null>(null)
  const composing = useRef(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(flashTimer.current), [])
  const input = useRef<HTMLInputElement>(null)
  // The list a change in flight is turning the tags into: a second change before the first lands starts from it, not from the old tags (which would bring a just-removed one back).
  const pending = useRef<string[] | null>(null)
  const change = async (next: string[]) => {
    pending.current = next
    try {
      return await onChange(next)
    } finally {
      if (pending.current === next) pending.current = null
    }
  }
  /** × and Backspace take one tag out; a refused or failed save is said out loud, since the tag simply stays. */
  const remove = async (tag: string) => {
    const ok = await change((pending.current ?? value).filter((x) => x !== tag)).then((r) => r !== false, () => false)
    if (!ok) toast({ tone: 'warn', title: t('desk.tagRemoveFailed'), detail: tag })
  }
  /** Adds the tags in `raw`; resolves false when the change was refused. It never touches the box, so text typed after a pasted comma stays. */
  const add = async (raw: string): Promise<boolean> => {
    const parts = raw.split(/[,，]+/).map((x) => x.trim()).filter(Boolean)
    if (!parts.length) return true
    const base = pending.current ?? value
    const next = [...base]
    for (const tag of parts) {
      const same = next.find((x) => x.toLowerCase() === tag.toLowerCase())
      if (same) {
        setFlash(same)
        clearTimeout(flashTimer.current)
        flashTimer.current = setTimeout(() => setFlash(null), 900)
      } else next.push(tag)
    }
    if (next.length === base.length) return true
    try {
      return (await change(next)) !== false
    } catch {
      return false
    }
  }
  const addBuffer = async () => {
    if (composing.current) return
    const sent = buffer
    // Only what was sent is taken out: text typed while the save was slow stays, and is not sent a second time.
    if (await add(sent)) setBuffer(current => current.startsWith(sent) ? current.slice(sent.length) : current)
  }
  /** A comma, typed or pasted, closes the tags before it; what follows the last one stays in the box. */
  const takeText = (text: string) => {
    const last = Math.max(text.lastIndexOf(','), text.lastIndexOf('，'))
    if (!composing.current && last >= 0) {
      setBuffer(text.slice(last + 1))
      void add(text.slice(0, last)).then(ok => {
        if (!ok) setBuffer(current => text.slice(0, last + 1) + current)
      })
    } else setBuffer(text)
  }
  return (
    <div className="l-input !mt-0 flex flex-wrap items-center gap-1 min-h-[30px]" onClick={() => input.current?.focus()}>
      {value.map((tag) => (
        <span key={tag} className={`inline-flex items-center gap-1 px-1.5 h-5 rounded text-meta ${flash === tag ? 'bg-accent/40' : 'bg-ink/10'}`} data-flash={flash === tag || undefined}>
          {tag}
          <button type="button" className="text-fg-3 hover:text-fg" aria-label={`${t('desk.comboRemove')} ${tag}`} onClick={() => void remove(tag)}>
            ×
          </button>
        </span>
      ))}
      <input
        ref={input}
        aria-label={label}
        className="flex-1 min-w-[70px] bg-transparent outline-none text-ui"
        placeholder={value.length ? '' : placeholder}
        value={buffer}
        onCompositionStart={() => { composing.current = true }}
        // A comma typed through an IME arrives while composing; it is split as soon as the composition ends.
        onCompositionEnd={(e) => { composing.current = false; takeText(e.currentTarget.value) }}
        onChange={(e) => takeText(e.target.value)}
        onBlur={() => void addBuffer()}
        onKeyDown={(e) => {
          if (composing.current || e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            void addBuffer()
          } else if (e.key === 'Backspace' && !buffer) {
            // The last of what is left once the removal in flight lands, not of the list this render saw.
            const last = (pending.current ?? value).at(-1)
            if (last !== undefined) void remove(last)
          }
          else if (e.key === 'Escape' && buffer) {
            setBuffer('')
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      />
    </div>
  )
}

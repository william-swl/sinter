import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToasts, type Toast } from '../store/toasts'

const DOT: Record<Toast['tone'], string> = { success: 'bg-mastered', warn: 'bg-exploring', accent: 'bg-accent-fg', error: 'bg-danger' }

function ToastCard({ toast }: { toast: Toast }) {
  const { t } = useTranslation()
  const dismiss = useToasts((s) => s.dismiss)
  // R-DESK-11: the countdown stops while the pointer or the keyboard focus is on the toast, and starts over when it leaves.
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const paused = hovered || focused
  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismiss(toast.id), toast.tone === 'error' ? 8000 : toast.action ? 8000 : 3200)
    return () => clearTimeout(timer)
  }, [toast.id, toast.action, toast.tone, toast.count, dismiss, paused])

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto relative overflow-hidden flex items-start gap-2.5 pl-3.5 pr-8 py-3 rounded-xl border max-w-[330px] select-text ${toast.tone === 'error' ? 'border-danger/50' : 'border-line'} animate-modal bg-[var(--bg-toast)] shadow-[var(--shadow-toast)] backdrop-blur-md`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
    >
      <button type="button" className="absolute top-1.5 right-1.5 l-btn l-btn-sm !px-1.5 text-fg-3" aria-label={t('toast.dismiss')} onClick={() => dismiss(toast.id)}>
        ×
      </button>
      <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${DOT[toast.tone]}`} />
      <div className="min-w-0">
        <div className="text-ui font-medium text-fg leading-snug">
          {toast.title}
          {(toast.count ?? 1) > 1 && <span className="ml-1.5 rounded-full bg-ink/10 px-1.5 text-2xs font-mono-num text-fg-2" data-testid="toast-count">×{toast.count}</span>}
        </div>
        {toast.detail && <div className="text-meta text-fg-2 mt-0.5 leading-snug whitespace-pre-line break-words">{toast.detail}</div>}
        {toast.action && (
          <button
            type="button"
            className="mt-1.5 l-btn l-btn-subtle l-btn-sm"
            onClick={() => {
              toast.action!.run()
              dismiss(toast.id)
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  )
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  return (
    <div className="fixed bottom-9 right-4 z-[70] flex flex-col-reverse gap-2 pointer-events-none" aria-live="polite">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  )
}

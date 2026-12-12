import { useEffect } from 'react'
import { useToasts, type Toast } from '../store/toasts'

const DOT: Record<Toast['tone'], string> = { success: 'bg-mastered', warn: 'bg-exploring', accent: 'bg-accent-fg' }

function ToastCard({ toast }: { toast: Toast }) {
  const dismiss = useToasts((s) => s.dismiss)
  useEffect(() => {
    const timer = setTimeout(() => dismiss(toast.id), toast.action ? 8000 : 3200)
    return () => clearTimeout(timer)
  }, [toast.id, toast.action, dismiss])

  return (
    <div role="status" className="pointer-events-auto relative overflow-hidden flex items-start gap-2.5 px-3.5 py-3 rounded-xl border border-line max-w-[330px] animate-modal bg-[var(--bg-toast)] shadow-[var(--shadow-toast)] backdrop-blur-md">
      <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${DOT[toast.tone]}`} />
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-fg leading-snug">{toast.title}</div>
        {toast.detail && <div className="text-meta text-fg-2 mt-0.5 leading-snug">{toast.detail}</div>}
        {toast.action && (
          <button
            type="button"
            className="mt-1.5 l-btn l-btn-subtle h-6 px-2 text-meta"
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
    <div className="fixed bottom-9 right-4 z-50 flex flex-col gap-2 pointer-events-none" aria-live="polite">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  )
}

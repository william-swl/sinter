import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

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
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      if (e.key !== 'Enter' || !onConfirm || e.isComposing) return
      // Enter inside a text box or on a button keeps its own meaning.
      const target = e.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName)) return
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
        role="dialog"
        aria-label={label ?? (typeof title === 'string' ? title : undefined)}
        data-testid={testId}
        className={`${width} max-w-[94vw] max-h-[88vh] overflow-auto soft-modal animate-modal border border-line p-4 text-ui`}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            <h2 className="m-0 text-title font-semibold text-fg">{title}</h2>
            {subtitle && <p className="m-0 mt-0.5 text-meta text-fg-3">{subtitle}</p>}
          </div>
          <button className="l-btn l-btn-sm" aria-label={t('desk.close')} onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

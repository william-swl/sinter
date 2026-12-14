import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { taskProblemText } from '../workspace/problems'

/** Top-bar compiler status (prototype `compiler-pill`, R-COMP-02 / R-COMP-06). */
export function CompilerPill() {
  const { t } = useTranslation()
  const compiler = useLearning((s) => s.compiler)
  const [now, setNow] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const concepts = useWorkspace((s) => s.view?.concepts) ?? []
  // R-COMP-08: the list of what is waiting and why it failed closes on Escape or a click elsewhere.
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open])

  useEffect(() => {
    if (compiler.state !== 'debouncing') return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [compiler.state])

  const seconds = compiler.state === 'debouncing' ? Math.max(0, Math.ceil((Date.parse(compiler.nextAt) - now) / 1000)) : 0
  const dot = compiler.state === 'idle' ? 'bg-mastered' : compiler.state === 'error' ? 'bg-danger' : 'bg-exploring'
  const label =
    compiler.state === 'idle'
      ? t('compiler.synced')
      : compiler.state === 'debouncing'
        ? t('compiler.debouncing', { seconds })
        : compiler.state === 'running'
          ? t('compiler.running')
          : t('compiler.failed')
  const detail = compiler.state === 'debouncing' || compiler.state === 'error' ? compiler : null
  const canFlush = detail !== null

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-2 px-2.5 h-6 rounded-full text-meta border border-line-subtle bg-ink/[0.025]" data-testid="compiler-pill">
      <span className={`w-1.5 h-1.5 rounded-full ${dot} ${compiler.state === 'running' ? 'pulse-dot' : ''}`} />
      {canFlush ? (
        <button type="button" aria-expanded={open} aria-haspopup="dialog" className={compiler.state === 'error' ? 'text-danger' : 'text-fg-2'} onClick={() => setOpen((o) => !o)}>
          {label}
        </button>
      ) : (
        <span className={compiler.state === 'error' ? 'text-danger' : 'text-fg-2'}>{label}</span>
      )}
      {open && detail && (
        <div role="dialog" aria-label={t('compiler.detailTitle')} className="absolute right-0 top-7 z-30 w-[320px] max-w-[80vw] p-2.5 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)] space-y-1.5 text-dense" data-testid="compiler-detail">
          <div className="text-xs text-fg-3">{t('compiler.waiting', { count: detail.pending })}</div>
          <ul className="space-y-0.5">
            {detail.concepts.map((id) => (
              <li key={id} className="truncate text-fg">
                {concepts.find((c) => c.id === id)?.title ?? id}
              </li>
            ))}
          </ul>
          {detail.state === 'error' && (
            <p className="text-danger select-text break-words" data-testid="compiler-problem">
              {taskProblemText(t, detail.problem)}
            </p>
          )}
          <div className="flex justify-end gap-1.5 pt-1">
            {detail.state === 'error' && (
              <button type="button" className="l-btn l-btn-subtle l-btn-sm" onClick={() => void window.sinter.compiler.skip().then(() => setOpen(false))}>
                {t('compiler.skip')}
              </button>
            )}
            <button type="button" className="l-btn l-btn-primary l-btn-sm" onClick={() => void window.sinter.compiler.flush()}>
              {detail.state === 'error' ? t('compiler.retry') : t('compiler.compileNow')}
            </button>
          </div>
        </div>
      )}
      {canFlush && (
        <button type="button" className="px-1.5 py-0.5 rounded text-2xs font-medium bg-accent/20 text-accent-soft hover:bg-accent/35 transition-colors" onClick={() => void window.sinter.compiler.flush()}>
          {t('compiler.compileNow')}
        </button>
      )}
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { taskProblemText } from '../workspace/problems'

/** Top-bar compiler status (prototype `compiler-pill`, R-COMP-02 / R-COMP-06). */
export function CompilerPill() {
  const { t } = useTranslation()
  const compiler = useLearning((s) => s.compiler)
  const [now, setNow] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const skipButton = useRef<HTMLButtonElement>(null)
  // Backing out of "skip all?" puts the focus back on the button that asked it, which the question had replaced.
  const backOut = () => {
    setConfirming(false)
    requestAnimationFrame(() => skipButton.current?.focus())
  }
  const concepts = useWorkspace((s) => s.view?.concepts) ?? []
  // R-COMP-08: the list of what is waiting and why it failed closes on Escape or a click elsewhere.
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      // Another layer (a dialog, a menu) already took this Esc.
      if (e instanceof KeyboardEvent && (e.key !== 'Escape' || e.defaultPrevented)) return
      if (e instanceof KeyboardEvent) {
        e.preventDefault()
        e.stopPropagation()
      }
      if (e instanceof KeyboardEvent && confirming) {
        // Escape first backs out of "skip all?", and only then closes the list.
        backOut()
        return
      }
      if (e instanceof KeyboardEvent || !box.current?.contains(e.target as Node)) {
        setOpen(false)
        setConfirming(false)
        // Escape hands the focus back to the pill.
        if (e instanceof KeyboardEvent) trigger.current?.focus()
      }
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open, confirming])

  useEffect(() => {
    if (compiler.state !== 'debouncing') return
    // The first frame counts down from now, not from whenever the clock last ticked.
    const first = setTimeout(() => setNow(Date.now()), 0)
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [compiler.state])

  // The detail panel is nudged back inside the window when the pill sits near an edge.
  // It is measured when it opens, when the panel's kind changes and when the window is resized — not on every countdown tick.
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    const place = () => {
      el.style.marginLeft = ''
      const r = el.getBoundingClientRect()
      const dx = r.left < 8 ? 8 - r.left : r.right > window.innerWidth - 8 ? window.innerWidth - 8 - r.right : 0
      if (dx) el.style.marginLeft = `${dx}px`
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, compiler.state])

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
  async function act(run: () => Promise<unknown>, after?: () => void) {
    if (busy) return
    setBusy(true)
    try {
      await run()
      after?.()
    } catch {
      toast({ tone: 'warn', title: t('compiler.actionFailed') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-2 px-2.5 h-6 rounded-full text-meta border border-line-subtle bg-ink/[0.025]" data-testid="compiler-pill">
      <button ref={trigger} type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? 'compiler-detail' : undefined} className={`flex items-center whitespace-nowrap gap-2 h-6 -ml-2.5 pl-2.5 pr-1 ${compiler.state === 'error' ? 'text-danger' : 'text-fg-2'}`} onClick={() => setOpen((o) => !o)}>
        <span className={`w-1.5 h-1.5 rounded-full ${dot} ${compiler.state === 'running' ? 'pulse-dot' : ''}`} />
        {label}
      </button>
      {open && !detail && (
        <div ref={panel} id="compiler-detail" role="dialog" aria-label={t('compiler.detailTitle')} className="absolute left-1/2 -translate-x-1/2 top-7 z-30 w-[260px] max-w-[80vw] p-2.5 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)] text-dense text-fg-2" data-testid="compiler-detail">
          {t(compiler.state === 'running' ? 'compiler.runningDetail' : 'compiler.idleDetail')}
        </div>
      )}
      {open && detail && (
        <div ref={panel} id="compiler-detail" role="dialog" aria-label={t('compiler.detailTitle')} className="absolute left-1/2 -translate-x-1/2 top-7 z-30 w-[320px] max-w-[80vw] max-h-[60vh] overflow-y-auto p-2.5 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)] space-y-1.5 text-dense" data-testid="compiler-detail">
          <div className="text-xs text-fg-3">{t('compiler.waiting', { count: detail.pending })}</div>
          <ul className="space-y-0.5">
            {detail.concepts.map((id) => (
              <li key={id} className="truncate">
                {(() => {
                  const c = concepts.find((x) => x.id === id)
                  return c ? (
                    <button type="button" className="truncate max-w-full text-fg hover:text-accent-soft" onClick={() => (useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' }), setOpen(false))}>
                      {c.title}
                    </button>
                  ) : (
                    <span className="text-fg">{id}</span>
                  )
                })()}
              </li>
            ))}
          </ul>
          {detail.state === 'error' && (
            <p className="text-danger select-text break-words" data-testid="compiler-problem">
              {taskProblemText(t, detail.problem)}
            </p>
          )}
          {detail.state === 'error' &&
            (confirming ? (
              <div className="space-y-1.5 pt-1" role="alert" data-testid="skip-confirm">
                <p className="text-fg-2">{t('compiler.skipAsk', { count: detail.pending })}</p>
                <div className="flex justify-end gap-1.5">
                  <button type="button" className="l-btn l-btn-subtle l-btn-sm" autoFocus onClick={backOut}>
                    {t('desk.cancel')}
                  </button>
                  <button
                    type="button"
                    className="l-btn l-btn-danger l-btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void act(() => window.sinter.compiler.skip(), () => {
                        setConfirming(false)
                        setOpen(false)
                      })
                    }
                  >
                    {t('compiler.skip')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end pt-1">
                <button ref={skipButton} type="button" className="l-btn l-btn-subtle l-btn-sm" onClick={() => setConfirming(true)}>
                  {t('compiler.skip')}
                </button>
              </div>
            ))}
        </div>
      )}
      {canFlush && (
        <button type="button" className="px-1.5 py-0.5 rounded text-2xs font-medium bg-accent/20 text-accent-soft hover:bg-accent/35 transition-colors" disabled={busy} onClick={() => void act(() => window.sinter.compiler.flush())}>
          {t(detail?.state === 'error' ? 'compiler.retry' : 'compiler.compileNow')}
        </button>
      )}
    </div>
  )
}

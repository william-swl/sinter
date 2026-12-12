import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLearning } from '../store/learning'

/** Top-bar compiler status (prototype `compiler-pill`, R-COMP-02 / R-COMP-06). */
export function CompilerPill() {
  const { t } = useTranslation()
  const compiler = useLearning((s) => s.compiler)
  const [now, setNow] = useState(() => Date.now())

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
  const canFlush = compiler.state === 'debouncing' || compiler.state === 'error'

  return (
    <div className="flex shrink-0 items-center gap-2 px-2.5 h-6 rounded-full text-meta border border-line-subtle bg-ink/[0.025]" data-testid="compiler-pill">
      <span className={`w-1.5 h-1.5 rounded-full ${dot} ${compiler.state === 'running' ? 'pulse-dot' : ''}`} />
      <span className={compiler.state === 'error' ? 'text-danger' : 'text-fg-2'}>{label}</span>
      {canFlush && (
        <button type="button" className="px-1.5 py-0.5 rounded text-2xs font-medium bg-accent/20 text-accent-soft hover:bg-accent/35 transition-colors" onClick={() => void window.sinter.compiler.flush()}>
          {t('compiler.compileNow')}
        </button>
      )}
    </div>
  )
}

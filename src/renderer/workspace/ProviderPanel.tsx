import { ChevronDown, ChevronUp, CirclePause, Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsDialog } from '../store/settings'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { circuitCauseText, healthProblemText } from './problems'

/**
 * Provider health, config errors and the circuit breaker (R-PROV-06/07, R-FS-10).
 * Without `full` this is the alert strip at the bottom of the left pane: it shows only while something is wrong and can fold to one line.
 * With `full` (the settings dialog) every provider is listed, healthy or not; with `compact` as well, only what needs action is shown (pauses and config errors) and the providers themselves are left to the cards beside it.
 */
export function ProviderPanel({ full = false, compact = false }: { full?: boolean; compact?: boolean }) {
  const { t } = useTranslation()
  const status = useWorkspace((s) => s.providers)
  const resume = useWorkspace((s) => s.resume)
  const [folded, setFolded] = useState(false)
  // One count per provider, however many ways it is failing, plus the config errors and the shared token budget when it is spent.
  const failing = status
    ? new Set([...status.providers.filter((p) => p.ok === false).map((p) => p.id), ...(status.circuit.providers ?? []).map((c) => c.id)]).size + status.configErrors.length + (status.circuit.cause?.kind === 'tokens' ? 1 : 0)
    : 0
  // A new failure opens a folded strip again; the person folded it for the failures they had already seen.
  const [seen, setSeen] = useState(0)
  if (failing !== seen) {
    setSeen(failing)
    if (failing > seen && folded) setFolded(false)
  }
  const [busy, setBusy] = useState(false)
  // One action at a time; a failure is said out loud instead of leaving the button looking dead.
  const act = async (run: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try {
      await run()
    } catch {
      toast({ tone: 'warn', title: t('providers.actionFailed') })
    } finally {
      setBusy(false)
    }
  }
  if (!status || (status.providers.length === 0 && status.configErrors.length === 0)) return null
  const open = status.circuit.open
  // R-PROV-07: when everything works there is one quiet line; any problem opens the details by itself.
  const healthy = !open && status.configErrors.length === 0 && status.providers.every((p) => p.ok !== false)
  if (healthy && (!full || compact)) return null
  if (compact && !status.circuit.providers?.length && status.circuit.cause?.kind !== 'tokens' && status.configErrors.length === 0) return null
  if (!full && folded)
    return (
      <div className="px-2.5 h-7 border-t border-line-subtle bg-inset text-meta shrink-0 flex items-center gap-2" data-testid="provider-summary">
        <span className="w-1.5 h-1.5 rounded-full bg-danger" />
        <span className="text-fg-2 flex-1 truncate">{t('providers.attention', { count: Math.max(1, failing) })}</span>
        <button type="button" className="l-btn l-btn-sm" aria-expanded={false} aria-label={t('providers.expand')} onClick={() => setFolded(false)}>
          <ChevronUp className="w-3 h-3" />
        </button>
      </div>
    )

  return (
    <div className={`p-2 text-meta shrink-0 space-y-1 overflow-y-auto ${full ? '' : 'border-t border-line-subtle bg-inset max-h-[40%]'}`} data-testid="provider-panel">
      {/* R-PROV-06: one card per pause — each provider's own, and the shared token budget. */}
      {[
        ...(status.circuit.providers ?? []).map((p) => ({ key: p.id, label: p.id, cause: p.cause, provider: p.id })),
        ...(status.circuit.cause?.kind === 'tokens' ? [{ key: 'budget', label: '', cause: status.circuit.cause, provider: undefined }] : [])
      ].map((card) => (
        <div key={card.key} className="mb-1.5 p-2 rounded-md border border-exploring/30 bg-exploring/8" role="status">
          <div className="flex items-center gap-1.5 text-exploring font-medium">
            <CirclePause className="w-3.5 h-3.5" />
            {card.provider ? t('providers.pausedProvider', { id: card.provider }) : t('providers.paused')}
          </div>
          <div className="mt-0.5 text-fg-2 leading-snug">{circuitCauseText(t, card.cause)}</div>
          <button type="button" className="mt-1.5 l-btn l-btn-subtle h-6 px-2 text-meta" disabled={busy} onClick={() => void act(() => resume(card.provider))}>
            <Play className="w-3 h-3" />
            {t('providers.resume')}
          </button>
        </div>
      ))}

      {status.configErrors.map((e) => (
        <div key={e} className="text-danger leading-snug" title={e}>
          <span className="font-medium">{t('providers.configError')}</span> <span className="text-fg-2 break-words">{e}</span>
        </div>
      ))}

      <div className="flex gap-1.5 pb-0.5 items-center">
        {!full && (
          <button type="button" className="l-btn l-btn-sm" aria-expanded aria-label={t('providers.collapse')} onClick={() => setFolded(true)}>
            <ChevronDown className="w-3 h-3" />
          </button>
        )}
        {!compact && (
          <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" disabled={busy} onClick={() => void act(() => window.sinter.providers.recheck())}>
            {t('providers.recheck')}
          </button>
        )}
        {/* Inside the settings dialog the person is already there. */}
        {!full && (
          <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => useSettingsDialog.getState().show()}>
            {t('providers.openSettings')}
          </button>
        )}
      </div>

      {status.providers.filter((p) => !compact && (full || p.ok === false)).map((p) => {
        const problem = p.ok === false ? (p.problem ? healthProblemText(t, p.problem) : (p.detail ?? '')) : ''
        // Amber only for a provider that is itself paused, or for all of them while the shared token budget is spent.
        const paused = open && ((status.circuit.providers ?? []).some((c) => c.id === p.id) || status.circuit.cause?.kind === 'tokens')
        const dot = p.ok === null ? 'bg-fg-3 pulse-dot' : p.ok ? (paused ? 'bg-exploring' : 'bg-mastered') : 'bg-danger'
        return (
          <div key={p.id} title={p.ok ? p.detail : problem}>
            <div className={`flex items-center justify-between gap-2 ${p.ok === false ? 'text-danger' : 'text-fg-2'}`}>
              <span className="flex items-center gap-1.5 min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
                <span className="font-mono-num text-xs truncate">{p.id}</span>
              </span>
              <span className={`font-mono-num text-2xs whitespace-nowrap truncate ${p.ok === false ? 'text-danger' : 'text-fg-3'}`}>
                {p.ok === null ? t('providers.checking') : p.ok ? (status.models[p.id] ?? p.detail) : t('providers.unreachable')}
              </span>
            </div>
            {p.ok === false && <div className="pl-3 text-xs text-fg-2 leading-snug">{problem}</div>}
          </div>
        )
      })}
    </div>
  )
}

import { CirclePause, Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'
import { circuitCauseText, healthProblemText } from './problems'

/** Bottom of the left pane: provider health, config errors and the circuit breaker (R-PROV-06/07, R-FS-10). */
export function ProviderPanel() {
  const { t } = useTranslation()
  const status = useWorkspace((s) => s.providers)
  const resume = useWorkspace((s) => s.resume)
  if (!status || (status.providers.length === 0 && status.configErrors.length === 0)) return null
  const open = status.circuit.open

  return (
    <div className="p-2 border-t border-line-subtle bg-inset text-meta shrink-0 space-y-1" data-testid="provider-panel">
      {open && (
        <div className="mb-1.5 p-2 rounded-md border border-exploring/30 bg-exploring/8" role="status">
          <div className="flex items-center gap-1.5 text-exploring font-medium">
            <CirclePause className="w-3.5 h-3.5" />
            {t('providers.paused')}
          </div>
          <div className="mt-0.5 text-fg-2 leading-snug">{circuitCauseText(t, status.circuit.cause)}</div>
          <button type="button" className="mt-1.5 l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void resume()}>
            <Play className="w-3 h-3" />
            {t('providers.resume')}
          </button>
        </div>
      )}

      {status.configErrors.map((e) => (
        <div key={e} className="text-danger leading-snug" title={e}>
          <span className="font-medium">{t('providers.configError')}</span> <span className="text-fg-2 break-words">{e}</span>
        </div>
      ))}

      <div className="flex gap-1.5 pb-0.5">
        <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void window.sinter.providers.recheck()}>
          {t('providers.recheck')}
        </button>
        <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => useSettingsDialog.getState().show()}>
          {t('providers.openSettings')}
        </button>
      </div>

      {status.providers.map((p) => {
        const problem = p.ok === false ? (p.problem ? healthProblemText(t, p.problem) : (p.detail ?? '')) : ''
        const dot = p.ok === null ? 'bg-fg-3 pulse-dot' : p.ok ? (open ? 'bg-exploring' : 'bg-mastered') : 'bg-danger'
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

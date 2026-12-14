import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EvidenceAudit, AuditOutcome } from '../../shared/audit'
import { Lamp } from './Lamp'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'
import { parseAnchor } from './ClaimDraftDialog'

/** Opens the passage an anchor points at, in the source tab. */
function readAnchor(anchor: string) {
  const a = parseAnchor(anchor)
  if (a) useLearning.getState().show({ id: sourceTabId(a.source, a.chunkId), title: sourceTabTitle(a.source, null), data: 'source' })
}

type Status = { audit: EvidenceAudit | null; current: boolean; configured: boolean }
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)
const TONE = { supported: 'bg-mastered', partial: 'bg-exploring', unsupported: 'bg-exploring', contradicted: 'bg-danger' } as const

/** R-AUD-02..05: the evidence check of a claim or concept, in words: metrics, each risk, each statement. */
export function EvidencePanel({ id }: { id: string }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const [status, setStatus] = useState<Status | null>(null)
  const [running, setRunning] = useState(false)
  const [outcome, setOutcome] = useState<AuditOutcome | null>(null)

  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () =>
      window.sinter.audit.status(id).then(
        (s) => (setStatus(s), setFailed(false)),
        () => setFailed(true)
      ),
    [id]
  )
  useEffect(() => {
    void load()
  }, [load, view])
  if (!status)
    return failed ? (
      <section className="p-3 rounded-lg border border-line-subtle flex items-center gap-2 text-meta" role="alert" data-testid="evidence-panel">
        <span className="text-danger">{t('audit.loadFailed')}</span>
        <button className="l-btn l-btn-sm" onClick={() => void load()}>
          {t('desk.retry')}
        </button>
      </section>
    ) : null
  const run = async () => {
    if (running) return
    // The last verdict is not left on screen while the next one is being made.
    setOutcome(null)
    setRunning(true)
    try {
      setOutcome(await window.sinter.audit.run(id))
      await load()
    } catch {
      setOutcome('failed')
    } finally {
      setRunning(false)
    }
  }
  const { audit } = status
  return (
    <section className="p-3 rounded-lg border border-line-subtle space-y-2" data-testid="evidence-panel" aria-label={t('audit.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-ui">{t('audit.title')}</b>
        {audit && <Lamp kind="evidence" value={status.current ? audit.light : 'pending'} />}
        <span className="flex-1" />
        <button className="l-btn l-btn-sm" disabled={!status.configured || running} aria-busy={running} onClick={() => void run()}>
          {t(running ? 'audit.running' : 'audit.run')}
        </button>
      </div>
      {!status.configured && (
        <p className="text-meta text-fg-2" data-testid="audit-unconfigured">
          {t('audit.unconfigured')}{' '}
          <button className="l-btn l-btn-sm" onClick={() => useSettingsDialog.getState().show()}>
            {t('settings.open')}
          </button>
        </p>
      )}
      {outcome && outcome !== 'done' && <p className="text-meta text-fg-2">{t(`audit.outcome.${outcome}`)}</p>}
      {audit && !status.current && (
        <p className="text-meta text-review" role="status" data-testid="audit-stale">
          {t('audit.stale')}
        </p>
      )}
      {audit && (
        <div className={status.current ? '' : 'opacity-60'}>
          <div className="flex gap-4 text-meta">
            <span>
              {t('audit.coverage')} <b className="font-mono-num">{pct(audit.coverage)}</b>
            </span>
            <span>
              {t('audit.accuracy')} <b className="font-mono-num">{pct(audit.accuracy)}</b>
            </span>
          </div>
          {audit.risks.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-1.5" data-testid="audit-risks">
              {audit.risks.map((r) => (
                <li key={r} className="px-2 rounded-full border border-review/40 bg-review/10 text-meta text-review">
                  {t(`audit.risk.${r}`)}
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-2 space-y-1.5">
            {audit.statements.map((s, i) => (
              <li key={i} className="p-2 rounded border border-line-subtle text-dense" data-testid="audit-statement">
                <div className="flex items-center gap-2 text-meta">
                  <i className={`w-2 h-2 rounded-full ${TONE[s.verdict]}`} aria-hidden />
                  {t(`audit.verdict.${s.verdict}`)}
                </div>
                <div>{s.text}</div>
                {s.reason && <div className="text-meta text-fg-2">{s.reason}</div>}
                {s.pairs.map((p) => (
                  <div key={p.anchor} className="font-mono-num text-meta text-fg-2 break-all">
                    <button type="button" disabled={!parseAnchor(p.anchor)} className="text-left underline decoration-dotted underline-offset-2 text-accent-fg hover:text-accent-soft disabled:no-underline disabled:text-fg-3" title={t('claims.draft.readSource')} onClick={() => readAnchor(p.anchor)}>
                      {p.anchor}
                    </button>{' '}
                    · {p.status === 'valid' ? t(p.supports ? 'audit.pair.supports' : 'audit.pair.doesNot') : t('audit.pair.invalid', { status: p.status })}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

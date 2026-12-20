import { useDrafts } from '../editor/drafts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EvidenceAudit, AuditOutcome } from '../../shared/audit'
import { Lamp } from './Lamp'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'
import { parseAnchor } from './ClaimDraftDialog'
import { anchorLabel } from './anchor'
import { ChevronDown, ChevronRight } from 'lucide-react'

/** Opens the passage an anchor points at, in the source tab. */
function readAnchor(anchor: string) {
  const a = parseAnchor(anchor)
  if (a) useLearning.getState().show({ id: sourceTabId(a.source, a.chunkId), title: sourceTabTitle(a.source, null), data: 'source' })
}

type Status = { audit: EvidenceAudit | null; current: boolean; configured: boolean; corrupt?: boolean }
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)
const TONE = { supported: 'bg-mastered', partial: 'bg-exploring', unsupported: 'bg-exploring', contradicted: 'bg-danger' } as const

/** R-AUD-02..05: the evidence check of a claim or concept, in words: metrics, each risk, each statement. */
export function EvidencePanel({ id }: { id: string }) {
  return <Evidence key={id} id={id} />
}

function Evidence({ id }: { id: string }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const [status, setStatus] = useState<Status | null>(null)
  const [running, setRunning] = useState(false)
  const [outcome, setOutcome] = useState<AuditOutcome | null>(null)

  const [failed, setFailed] = useState(false)
  // R-AUD-10: the details stay folded under a one-line summary so the text keeps the screen.
  const [open, setOpen] = useState(false)
  // Answers can arrive out of order (another claim was opened meanwhile): only the newest request's answer is used.
  const request = useRef(0)
  const load = useCallback(() => {
    const mine = ++request.current
    return window.sinter.audit.status(id).then(
      (s) => (mine === request.current ? (setStatus(s), setFailed(false), true) : false),
      () => (mine === request.current ? (setFailed(true), false) : false)
    )
  }, [id])
  const hasDraft = useDrafts((s) => !!s.claims[id] || !!s.notes[id])
  // What the status depends on from the workspace: this target's own row and the sources; a map zoom, another session or an unrelated claim does not ask again.
  const slice = JSON.stringify([view?.root, view?.claims.find((c) => c.id === id), view?.concepts.find((c) => c.id === id), view?.raw])
  useEffect(() => {
    void load()
  }, [load, slice, hasDraft])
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
      const result = await window.sinter.audit.run(id)
      setOutcome(result)
      const refreshed = await load()
      // A check the person asked for shows what it found — once what it found has really been read back.
      if (result === 'done' && refreshed) setOpen(true)
    } catch {
      setOutcome('failed')
    } finally {
      setRunning(false)
    }
  }
  const { audit } = status
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section className={`p-3 rounded-lg border border-line-subtle space-y-2 ${failed ? 'opacity-70' : ''}`} data-testid="evidence-panel" data-stale={failed || undefined} aria-label={t('audit.title')}>
      {hasDraft && <p className="m-0 text-meta text-fg-3" data-testid="audit-draft-note">{t('audit.draftNote')}</p>}
      {failed && (
        <div role="alert" className="flex items-center gap-2 text-meta" data-testid="audit-load-failed">
          <span className="text-danger">{t('audit.loadFailed')}</span>
          <button className="l-btn l-btn-sm" onClick={() => void load()}>
            {t('desk.retry')}
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {audit ? (
          <button type="button" className="inline-flex items-center gap-1 font-semibold text-ui" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Chevron className="w-3.5 h-3.5 text-fg-3" aria-hidden />
            {t('audit.title')}
          </button>
        ) : (
          <b className="text-ui">{t('audit.title')}</b>
        )}
        {audit && <Lamp kind="evidence" value={status.current ? audit.light : 'pending'} />}
        {audit && (
          <span className="text-meta text-fg-2" data-testid="audit-summary">
            {t('audit.coverage')} <b className="font-mono-num">{pct(audit.coverage)}</b> · {t('audit.accuracy')} <b className="font-mono-num">{pct(audit.accuracy)}</b>
            {audit.risks.length > 0 && ` · ${t('audit.riskCount', { count: audit.risks.length })}`}
          </span>
        )}
        <span className="flex-1" />
        <button className="l-btn l-btn-sm" disabled={!status.configured || running} aria-busy={running} onClick={() => void run()}>
          {t(running ? 'audit.running' : 'audit.run')}
        </button>
      </div>
      {!status.configured && (
        <p className="text-meta text-fg-2" data-testid="audit-unconfigured">
          {t('audit.unconfigured')}{' '}
          <button className="l-btn l-btn-sm" onClick={() => useSettingsDialog.getState().show('evidence_auditor')}>
            {t('settings.open')}
          </button>
        </p>
      )}
      {outcome && outcome !== 'done' && <p className="text-meta text-fg-2">{t(`audit.outcome.${outcome}`)}</p>}
      {status.corrupt && <p className="text-meta text-review" role="status" data-testid="audit-corrupt">{t('audit.corrupt')}</p>}
      {audit && !status.current && (
        <p className="text-meta text-review" role="status" data-testid="audit-stale">
          {t('audit.stale')}
        </p>
      )}
      {audit && open && (
        <div className={status.current ? '' : 'opacity-60'}>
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
                  <div key={p.anchor} className="text-meta text-fg-2">
                    <button type="button" disabled={!parseAnchor(p.anchor)} className="inline-flex max-w-full px-1.5 rounded-full border border-accent/30 bg-accent/10 text-meta text-accent-fg hover:text-accent-soft disabled:text-fg-3" title={t('claims.draft.readSource')} onClick={() => readAnchor(p.anchor)}>
                      <span className="truncate">{anchorLabel(t, p.anchor)}</span>
                    </button>{' '}
                    · {p.status === 'valid' ? t(p.supports ? 'audit.pair.supports' : 'audit.pair.doesNot') : t('audit.pair.invalid', { status: t(`source.status.${p.status}.title`, { defaultValue: p.status }) })}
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

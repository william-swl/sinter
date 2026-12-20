import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDoc } from '../../shared/claims'
import { useLearning } from '../store/learning'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { parseAnchor } from './ClaimDraftDialog'
import { anchorLabel } from './anchor'
import { useWorkspace } from '../store/workspace'
import { toast } from '../store/toasts'
import { onEscape } from '../ui/menu'

type Impact = Awaited<ReturnType<typeof window.sinter.claims.impacts>>[number]

/** R-AUD-07: new material may have met a failure condition you confirmed. You decide; nothing else changes. */
export function ImpactPanel({ doc, reload }: { doc: ClaimDoc; reload: () => Promise<unknown> }) {
  // Everything the panel remembers (folds, typed rebuttals, records on show) belongs to one claim: another claim starts afresh.
  return <Impact key={doc.id} doc={doc} reload={reload} />
}

function Impact({ doc, reload }: { doc: ClaimDoc; reload: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const [records, setRecords] = useState<Impact[]>([])
  // R-AUD-07: one acknowledgement at a time.
  const [acting, setActing] = useState(false)
  // Acknowledging clears the red mark, so it asks first.
  const [asking, setAsking] = useState(false)
  // 'failed' is not "nothing to show": the alert then has no evidence on display, and it must not be cleared unseen.
  const [load, setLoad] = useState<'loading' | 'ok' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    void window.sinter.claims.impacts(doc.id).then(
      (r) => live && (setRecords(r), setLoad('ok')),
      // The records already on screen stay (marked as possibly out of date by the error line); only an ack is held back.
      () => live && setLoad('failed')
    )
    return () => {
      live = false
    }
  }, [doc.id, doc.hash, view, attempt])
  const open = records.filter((r) => !r.acknowledged)
  if (!doc.impact_alert && open.length === 0) return null

  const acknowledge = async () => {
    if (acting) return
    setActing(true)
    try {
      const outcome = await window.sinter.claims.acknowledgeImpact({ id: doc.id, hash: doc.hash })
      if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
      await reload()
    } catch {
      toast({ tone: 'warn', title: t('claims.actionFailed') })
    } finally {
      setAsking(false)
      setActing(false)
    }
  }
  const openEvidence = (anchor: string) => {
    const a = parseAnchor(anchor)
    if (a) useLearning.getState().show({ id: sourceTabId(a.source, a.chunkId), title: sourceTabTitle(a.source, null), data: 'source' })
  }
  // A concept's paragraph is anchored as [[slug]]: it opens that concept.
  const conceptOf = (anchor: string) => {
    const slug = /^\[\[(.+)\]\]$/.exec(anchor)?.[1]
    return slug ? view?.concepts.find((c) => c.slug === slug) : undefined
  }
  return (
    <section className="p-3 rounded-lg border-l-[3px] border-danger bg-danger/5 space-y-2" role="alert" data-testid="impact-panel" aria-label={t('claims.impactPanel.title')}>
      <b className="text-ui text-danger">⚠ {t('claims.impactPanel.title')}</b>
      <p className="text-meta text-fg-2">{t('claims.impactPanel.help')}</p>
      {load === 'failed' && (
        <p className="m-0 text-meta text-danger" data-testid="impact-load-failed">
          {t('claims.impactPanel.loadFailed')}{' '}
          <button type="button" className="underline" onClick={() => (setLoad('loading'), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </p>
      )}
      {open.map((r, i) => (
        <div key={`${r.condition_id}-${r.anchor}-${r.detected_at}-${i}`} className="p-2 rounded border border-line-subtle text-dense space-y-1" data-testid="impact-record">
          <div className="text-meta text-fg-3">{t('claims.impactPanel.condition')}</div>
          <div>{r.condition}</div>
          <div className="text-meta text-fg-3">{t('claims.impactPanel.evidence')}</div>
          <mark className="block px-1">{r.excerpt}</mark>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex max-w-full px-1.5 rounded-full border border-accent/30 bg-accent/10 text-meta text-accent-fg" title={r.anchor}>
              <span className="truncate">{anchorLabel(t, r.anchor)}</span>
            </span>
            {conceptOf(r.anchor) && (
              <button className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => { const c = conceptOf(r.anchor); if (c) useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' }) }}>
                {t('claims.impactPanel.open')}
              </button>
            )}
            {parseAnchor(r.anchor) && (
              <button className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => openEvidence(r.anchor)}>
                {t('claims.impactPanel.open')}
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {asking ? (
          <span className="contents" onKeyDown={onEscape(() => setAsking(false))}>
            <span className="text-meta text-fg-2" data-testid="impact-ask">
              {t('claims.impactPanel.ackAsk')}
            </span>
            <button className="l-btn l-btn-subtle h-6 px-2 text-meta" disabled={acting} autoFocus onClick={() => setAsking(false)}>
              {t('desk.cancel')}
            </button>
            <button className="l-btn h-6 px-3 text-meta" disabled={acting || load !== 'ok'} aria-busy={acting} onClick={() => void acknowledge()}>
              {t('claims.impactPanel.ackConfirm')}
            </button>
          </span>
        ) : (
          <button className="l-btn h-6 px-3 text-meta" disabled={load !== 'ok'} onClick={() => setAsking(true)}>
            {t('claims.impactPanel.ack')}
          </button>
        )}
      </div>
    </section>
  )
}

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDraft, ClaimDraftRequest } from '../../shared/claims'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { useClaimDraft } from './draft'

const NO_CONCEPTS: never[] = []

/** R-CLM-05: AI proposes wording; nothing exists until the person confirms it here (R-CLM-04). */
export function ClaimDraftDialog() {
  const request = useClaimDraft((s) => s.request)
  // A new request remounts the form, so nothing from a previous draft lingers.
  return request ? <DraftForm key={`${request.origin}:${request.text}`} request={request} /> : null
}

function DraftForm({ request }: { request: ClaimDraftRequest }) {
  const { t } = useTranslation()
  const close = useClaimDraft((s) => s.close)
  const concepts = useWorkspace((s) => s.view?.concepts ?? NO_CONCEPTS)
  const [draft, setDraft] = useState<ClaimDraft | null>(null)
  const [failed, setFailed] = useState(false)
  const [title, setTitle] = useState('')
  const [claim, setClaim] = useState('')
  const [scope, setScope] = useState('')
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [related, setRelated] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void window.sinter.claims.draft(request).then(
      (d) => {
        if (!live) return
        setDraft(d)
        setTitle(d.title)
        setClaim(d.claim)
        setScope(d.scope)
      },
      () => live && setFailed(true)
    )
    return () => {
      live = false
    }
  }, [request])

  const toggle = <T,>(set: Set<T>, value: T, apply: (next: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    apply(next)
  }
  const create = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const made = await window.sinter.claims.create({
        title,
        claim,
        scope,
        evidence: draft.evidence,
        failure_conditions: draft.failure_conditions.filter((_, i) => ticked.has(i)),
        related_concepts: [...related],
        related_raw: draft.related_raw
      })
      if (made === 'invalid') return void toast({ tone: 'warn', title: t('claims.draft.invalid') })
      close()
      toast({ tone: 'success', title: t('claims.draft.created') })
      useLearning.getState().show({ id: made.id, title, data: 'claim' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-[var(--backdrop)] z-50 grid place-items-center p-4" role="dialog" aria-label={t('claims.draft.title')} data-testid="claim-draft">
      <div className="w-full max-w-xl max-h-full overflow-y-auto p-5 rounded-xl bg-surface space-y-3 text-ui">
        <div className="flex items-center gap-2">
          <b className="text-body">{t('claims.draft.title')}</b>
          <span className="px-2 rounded-full border border-line-subtle text-meta">hypothesis</span>
        </div>
        <p className="text-meta text-fg-2">{t('claims.draft.help')}</p>
        {!draft && !failed && <p className="text-fg-2">{t('claims.draft.loading')}</p>}
        {failed && (
          <p role="alert" className="text-danger">
            {t('claims.draft.failed')}
          </p>
        )}
        {draft && (
          <>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.titleField')}</span>
              <input className="w-full border border-line-subtle rounded p-1.5 bg-canvas" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.claim')}</span>
              <textarea className="w-full min-h-16 border border-line-subtle rounded p-1.5 bg-canvas" value={claim} onChange={(e) => setClaim(e.target.value)} />
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.scope')}</span>
              <textarea className="w-full min-h-12 border border-line-subtle rounded p-1.5 bg-canvas" value={scope} onChange={(e) => setScope(e.target.value)} />
            </label>
            <fieldset className="space-y-1">
              <legend className="text-meta text-fg-3">{t('claims.draft.failure')}</legend>
              {draft.failure_conditions.length === 0 && <p className="text-meta text-fg-2">{t('claims.draft.noFailure')}</p>}
              {draft.failure_conditions.map((f, i) => (
                <label key={i} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={ticked.has(i)} onChange={() => toggle(ticked, i, setTicked)} />
                  <span>{f}</span>
                </label>
              ))}
            </fieldset>
            <div className="text-meta text-fg-2 space-y-1" data-testid="draft-evidence">
              <span className="text-fg-3">{t('claims.draft.evidence')}</span>
              {draft.evidence.length === 0 && <div>{t('claims.draft.noEvidence')}</div>}
              {draft.evidence.map((e) => (
                <div key={e} className="font-mono-num break-all">
                  {e}
                </div>
              ))}
              {draft.unresolved.length > 0 && (
                <div role="alert" className="text-review">
                  {t('claims.draft.unresolved')} {draft.unresolved.join(' ')}
                </div>
              )}
            </div>
            {concepts.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="text-meta text-fg-3">{t('claims.draft.concepts')}</legend>
                <div className="flex flex-wrap gap-3">
                  {concepts.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={related.has(c.id)} onChange={() => toggle(related, c.id, setRelated)} />
                      {c.title}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
        <div className="flex gap-3 justify-end pt-1">
          <button className="l-btn l-btn-subtle px-3" onClick={close}>
            {t('desk.cancel')}
          </button>
          <button className="l-btn px-3 bg-accent text-on-accent" disabled={!draft || busy || !title.trim() || !claim.trim()} onClick={() => void create()}>
            {t('claims.draft.create')}
          </button>
        </div>
      </div>
    </div>
  )
}

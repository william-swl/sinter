import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDraft, ClaimDraftRequest } from '../../shared/claims'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { Modal } from '../ui/Modal'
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

/** `[^raw/a.md#s1_chunk2]` → where to read it. */
export function parseAnchor(raw: string): { source: string; chunkId: string } | null {
  const m = /^\[\^(.+)#([^\]#\s]+)\]$/.exec(raw)
  return m ? { source: m[1]!, chunkId: m[2]! } : null
}

function DraftForm({ request }: { request: ClaimDraftRequest }) {
  const { t } = useTranslation()
  const close = useClaimDraft((s) => s.close)
  const concepts = useWorkspace((s) => s.view?.concepts ?? NO_CONCEPTS)
  const [draft, setDraft] = useState<ClaimDraft | null>(null)
  const [failed, setFailed] = useState(false)
  // Bumped by "Try again": the request goes out once more.
  const [attempt, setAttempt] = useState(0)
  const [title, setTitle] = useState('')
  const [claim, setClaim] = useState('')
  const [scope, setScope] = useState('')
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  // Conditions the person writes themselves; they are part of the claim as soon as they are added.
  const [custom, setCustom] = useState<string[]>([])
  const [newCondition, setNewCondition] = useState('')
  const [related, setRelated] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void window.sinter.claims.draft(request).then(
      (d) => {
        if (!live) return
        setFailed(false)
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
  }, [request, attempt])

  const toggle = <T,>(set: Set<T>, value: T, apply: (next: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    apply(next)
  }
  const addCondition = () => {
    const text = newCondition.trim()
    if (!text || custom.includes(text)) return
    setCustom([...custom, text])
    setNewCondition('')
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
        failure_conditions: [...draft.failure_conditions.filter((_, i) => ticked.has(i)), ...custom],
        related_concepts: [...related],
        related_raw: draft.related_raw
      })
      if (made === 'invalid') return void toast({ tone: 'warn', title: t('claims.draft.invalid') })
      close()
      toast({ tone: 'success', title: t('claims.draft.created') })
      useLearning.getState().show({ id: made.id, title, data: 'claim' })
    } catch {
      // The dialog stays open with everything typed, so the claim can be tried again.
      toast({ tone: 'warn', title: t('claims.draft.createFailed') })
    } finally {
      setBusy(false)
    }
  }
  const read = (anchor: string) => {
    const a = parseAnchor(anchor)
    if (a) useLearning.getState().show({ id: sourceTabId(a.source, a.chunkId), title: sourceTabTitle(a.source, null), data: 'source' })
  }

  return (
    <Modal
      title={
        <span className="inline-flex items-center gap-2">
          {t('claims.draft.title')}
          <span className="px-2 rounded-full border border-line-subtle text-meta font-normal">{t('claims.status.hypothesis')}</span>
        </span>
      }
      label={t('claims.draft.title')}
      testId="claim-draft"
      width="w-[600px]"
      onClose={close}
    >
      <div className="space-y-3">
        <p className="m-0 text-meta text-fg-2">{t('claims.draft.help')}</p>
        {!draft && !failed && <p className="text-fg-2">{t('claims.draft.loading')}</p>}
        {failed && (
          <div role="alert" className="flex items-center gap-3 text-danger">
            <span>{t('claims.draft.failed')}</span>
            <button className="l-btn l-btn-sm" onClick={() => (setFailed(false), setAttempt((n) => n + 1))}>
              {t('chat.retry')}
            </button>
          </div>
        )}
        {draft && (
          <>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.titleField')}</span>
              <input className="l-input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.claim')}</span>
              <textarea className="l-input min-h-16" value={claim} onChange={(e) => setClaim(e.target.value)} />
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.scope')}</span>
              <textarea className="l-input min-h-12" value={scope} onChange={(e) => setScope(e.target.value)} />
            </label>
            <fieldset className="space-y-1 border-0 p-0 m-0">
              <legend className="text-meta text-fg-3">{t('claims.draft.failure')}</legend>
              {draft.failure_conditions.length === 0 && custom.length === 0 && <p className="text-meta text-fg-2">{t('claims.draft.noFailure')}</p>}
              {draft.failure_conditions.map((f, i) => (
                <label key={i} className="flex items-start gap-2">
                  <input type="checkbox" className="l-check mt-0.5" checked={ticked.has(i)} onChange={() => toggle(ticked, i, setTicked)} />
                  <span>{f}</span>
                </label>
              ))}
              {custom.map((f) => (
                <div key={f} className="flex items-start gap-2" data-testid="custom-condition">
                  <span className="mt-0.5 text-mastered">＋</span>
                  <span className="flex-1">{f}</span>
                  <button className="text-fg-3 hover:text-fg" aria-label={`${t('desk.removeRelated')} ${f}`} onClick={() => setCustom(custom.filter((x) => x !== f))}>
                    ✕
                  </button>
                </div>
              ))}
              <div className="flex gap-1.5 pt-1">
                <input
                  className="l-input !mt-0"
                  aria-label={t('claims.draft.addCondition')}
                  placeholder={t('claims.draft.addCondition')}
                  value={newCondition}
                  onChange={(e) => setNewCondition(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      addCondition()
                    }
                  }}
                />
                <button className="l-btn" disabled={!newCondition.trim()} onClick={addCondition}>
                  {t('claims.draft.addConditionButton')}
                </button>
              </div>
            </fieldset>
            <div className="text-meta text-fg-2 space-y-1" data-testid="draft-evidence">
              <span className="text-fg-3">{t('claims.draft.evidence')}</span>
              {draft.evidence.length === 0 && <div>{t('claims.draft.noEvidence')}</div>}
              {draft.evidence.map((e) => (
                <div key={e}>
                  <button type="button" className="font-mono-num break-all text-left underline decoration-dotted underline-offset-2 text-accent-fg hover:text-accent-soft" title={t('claims.draft.readSource')} onClick={() => read(e)}>
                    {e}
                  </button>
                </div>
              ))}
              {draft.unresolved.length > 0 && (
                <div role="alert" className="text-review">
                  {t('claims.draft.unresolved')} {draft.unresolved.join(' ')}
                </div>
              )}
            </div>
            {concepts.length > 0 && (
              <fieldset className="space-y-1 border-0 p-0 m-0">
                <legend className="text-meta text-fg-3">{t('claims.draft.concepts')}</legend>
                <div className="flex flex-wrap gap-3">
                  {concepts.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1.5">
                      <input type="checkbox" className="l-check" checked={related.has(c.id)} onChange={() => toggle(related, c.id, setRelated)} />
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
          <button className="l-btn l-btn-primary px-3" disabled={!draft || busy || !title.trim() || !claim.trim()} onClick={() => void create()}>
            {t('claims.draft.create')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

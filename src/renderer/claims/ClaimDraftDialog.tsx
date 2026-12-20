import { isMod } from '../../shared/shortcuts'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDraft, ClaimDraftRequest } from '../../shared/claims'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { Modal } from '../ui/Modal'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { Combobox } from '../ui/Combobox'
import { onEscape } from '../ui/menu'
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

/** A passage shown right under the anchor that cites it, so the dialog never has to be left to check it. */
function AnchorPreview({ anchor }: { anchor: string }) {
  const { t } = useTranslation()
  const a = parseAnchor(anchor)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<string | null | undefined>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!open || !a) return
    let live = true
    void window.sinter.source.read(a.source, a.chunkId).then(
      (p) => live && setText(p.text),
      () => live && setText(null)
    )
    return () => {
      live = false
    }
    // `a` is derived from `anchor` alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchor, attempt])
  return (
    <div>
      <button
        type="button"
        disabled={!a}
        aria-expanded={open}
        className="font-mono-num break-all text-left underline decoration-dotted underline-offset-2 text-accent-fg hover:text-accent-soft disabled:no-underline disabled:text-fg-3"
        title={t('claims.draft.readSource')}
        onClick={() => {
          // Opening again starts from the loading state, not from what the last time ended with.
          if (!open) setText(undefined)
          setOpen(!open)
        }}
      >
        {anchor}
      </button>
      {open && a && (
        <div className="mt-1 ml-3 border-l-2 border-line pl-2 text-xs text-fg-2 whitespace-pre-wrap max-h-32 overflow-auto select-text" data-testid="anchor-preview">
          {text !== undefined && text !== null && text.length > 800 && <span className="block text-2xs text-fg-3">{t('claims.draft.truncated', { count: text.length })}</span>}
          {text === undefined ? t('desk.loading') : text === null ? <>{t('desk.fail')} <button type="button" className="underline" onClick={() => (setText(undefined), setAttempt((n) => n + 1))}>{t('desk.retry')}</button></> : text.length > 800 ? `${text.slice(0, 800)}…` : text}
          <div>
            <button
              type="button"
              className="underline"
              onClick={() => {
                useLearning.getState().show({ id: sourceTabId(a.source, a.chunkId), title: sourceTabTitle(a.source, null), data: 'source' })
                // The dialog stays in front, so the person is told where the passage went.
                toast({ tone: 'success', title: t('claims.draft.openedBehind') })
              }}
            >
              {t('claims.draft.openSource')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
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
  // The concept being looked at is the natural one for a new claim to belong to.
  const [initialRelated] = useState<Set<string>>(() => {
    const active = useLearning.getState().active
    return new Set(active?.data === 'concept' && concepts.some((c) => c.id === active.id) ? [active.id] : [])
  })
  const [related, setRelated] = useState<Set<string>>(initialRelated)
  const [busy, setBusy] = useState(false)
  // Closing with text the person wrote asks first; a dialog nobody typed in closes at once.
  const [asking, setAsking] = useState(false)
  const dirty = !!draft && (title !== draft.title || claim !== draft.claim || scope !== draft.scope || custom.length > 0 || !!newCondition.trim() || related.size !== initialRelated.size || [...related].some((r) => !initialRelated.has(r)) || ticked.size > 0)
  const requestClose = () => { if (!busy) { if (dirty) setAsking(!asking); else close() } }

  useEffect(() => {
    let live = true
    const startRoot = useWorkspace.getState().view?.root
    void window.sinter.claims.draft(request).then(
      (d) => {
        if (!live) return
        // Another workspace was opened while the model wrote: that draft is about someone else's notes.
        if (useWorkspace.getState().view?.root !== startRoot) return void close()
        setFailed(false)
        setDraft(d)
        setTitle(d.title)
        setClaim(d.claim)
        setScope(d.scope)
      },
      () => {
        if (!live) return
        // The same check as for an answer: a failure that comes after another workspace was opened is not shown over it.
        if (useWorkspace.getState().view?.root !== startRoot) return void close()
        setFailed(true)
      }
    )
    return () => {
      live = false
    }
  }, [request, attempt, close])

  const toggle = <T,>(set: Set<T>, value: T, apply: (next: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    apply(next)
  }
  // A condition already in the list (ticked from the draft, or added by hand) is not added twice.
  const existing = (text: string) => custom.includes(text) || !!draft?.failure_conditions.some((c, i) => ticked.has(i) && c === text)
  const draftAt = (text: string) => draft?.failure_conditions.indexOf(text) ?? -1
  const addCondition = () => {
    const text = newCondition.trim()
    if (!text || existing(text)) return
    // Typing a condition the draft already suggested ticks that suggestion instead of adding a second copy.
    const at = draftAt(text)
    if (at >= 0) {
      setTicked(new Set([...ticked, at]))
      setNewCondition('')
      return
    }
    setCustom([...custom, text])
    setNewCondition('')
  }
  const create = async () => {
    if (!draft) return
    // A condition still sitting in the box counts: it would otherwise be lost without a word.
    const pendingText = newCondition.trim()
    const pendingAt = draftAt(pendingText)
    const conditions = [...draft.failure_conditions.filter((_, i) => ticked.has(i) || i === pendingAt), ...custom, ...(pendingText && !existing(pendingText) && pendingAt < 0 ? [pendingText] : [])]
    // The claim belongs to the workspace this was started in; if the person switched meanwhile, nothing follows them there.
    const startRoot = useWorkspace.getState().view?.root
    setBusy(true)
    try {
      const made = await window.sinter.claims.create({
        title,
        claim,
        scope,
        evidence: draft.evidence,
        failure_conditions: conditions,
        related_concepts: [...related],
        related_raw: draft.related_raw
      })
      if (made === 'invalid') return void toast({ tone: 'warn', title: t('claims.draft.invalid') })
      if (useWorkspace.getState().view?.root !== startRoot) return void close()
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
      onClose={requestClose}
    >
      <div className="space-y-3" onKeyDown={e => {
        if (isMod(e) && e.key === 'Enter' && !e.nativeEvent.isComposing && !asking && draft && title.trim() && claim.trim() && !busy) {
          e.preventDefault()
          e.stopPropagation()
          void create()
        }
      }}>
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
              <input className="l-input" value={title} aria-invalid={!title.trim() || undefined} aria-describedby={!title.trim() ? 'claim-title-error' : undefined} onChange={(e) => setTitle(e.target.value)} />
              {!title.trim() && <span id="claim-title-error" role="alert" className="block mt-0.5 text-meta text-danger">{t('requiredTitle')}</span>}
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.claim')}</span>
              <textarea className="l-input min-h-16" value={claim} aria-invalid={!claim.trim() || undefined} aria-describedby={!claim.trim() ? 'claim-text-error' : undefined} onChange={(e) => setClaim(e.target.value)} />
              {!claim.trim() && <span id="claim-text-error" role="alert" className="block mt-0.5 text-meta text-danger">{t('requiredClaim')}</span>}
            </label>
            <label className="block">
              <span className="text-meta text-fg-3">{t('claims.draft.scope')}</span>
              <textarea className="l-input min-h-12" value={scope} onChange={(e) => setScope(e.target.value)} />
            </label>
            <fieldset className="space-y-1 border-0 p-0 m-0">
              <legend className="text-meta text-fg-3">
                {t('claims.draft.failure')}
                {draft.failure_conditions.length > 0 && (
                  <span className="ml-2" data-testid="condition-count">
                    {t('claims.draft.confirmedCount', { n: ticked.size, total: draft.failure_conditions.length })}
                    <button
                      type="button"
                      className="ml-2 text-accent-soft hover:text-fg"
                      onClick={() => setTicked(ticked.size === draft.failure_conditions.length ? new Set() : new Set(draft.failure_conditions.map((_, i) => i)))}
                    >
                      {t(ticked.size === draft.failure_conditions.length ? 'claims.draft.clearAll' : 'claims.draft.confirmAll')}
                    </button>
                  </span>
                )}
              </legend>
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
                    // Plain Enter adds the condition and stops there; ⌘Enter belongs to the dialog (create) and adds nothing.
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !isMod(e)) {
                      e.preventDefault()
                      e.stopPropagation()
                      addCondition()
                    }
                  }}
                />
                <button className="l-btn" disabled={!newCondition.trim() || existing(newCondition.trim())} onClick={addCondition}>
                  {t('claims.draft.addConditionButton')}
                </button>
              </div>
              {newCondition.trim() && (
                <p role="status" className="m-0 text-meta text-fg-3" data-testid="condition-note">
                  {t(existing(newCondition.trim()) ? 'claims.draft.conditionExists' : 'claims.draft.conditionPending')}
                </p>
              )}
            </fieldset>
            <div className="text-meta text-fg-2 space-y-1" data-testid="draft-evidence">
              <span className="text-fg-3">{t('claims.draft.evidence')}</span>
              {draft.evidence.length === 0 && <div>{t('claims.draft.noEvidence')}</div>}
              {draft.evidence.map((e, i) => (
                <AnchorPreview key={`${e}-${i}`} anchor={e} />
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
                <Combobox
                  label={t('claims.draft.concepts')}
                  placeholder={t('desk.pickConcepts')}
                  options={concepts.map((c) => ({ value: c.id, label: c.title }))}
                  value={[...related]}
                  onChange={(next) => setRelated(new Set(next))}
                />
              </fieldset>
            )}
          </>
        )}
        {asking && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-danger" data-testid="draft-discard" onKeyDown={onEscape(() => setAsking(false))}>
            <span>{t('claims.draft.discardAsk')}</span>
            <button className="l-btn l-btn-sm" autoFocus onClick={() => setAsking(false)}>
              {t('claims.draft.keepEditing')}
            </button>
            <button className="l-btn l-btn-danger l-btn-sm" onClick={close}>
              {t('claims.draft.discard')}
            </button>
          </div>
        )}
        <div className="flex gap-3 justify-end pt-1">
          <button className="l-btn l-btn-subtle px-3" disabled={busy} onClick={requestClose}>
            {t('desk.cancel')}
          </button>
          <button className="l-btn l-btn-primary px-3" disabled={!draft || busy || !title.trim() || !claim.trim()} aria-busy={busy} onClick={() => void create()}>
            {t('claims.draft.create')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

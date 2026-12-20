import { useDrafts } from '../editor/drafts'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { isMod } from '../../shared/shortcuts'
import { useTranslation } from 'react-i18next'
import { claimSections } from '../../shared/claim-text'
import { parseChallenges } from '../../shared/challenges'
import type { ClaimDoc } from '../../shared/claims'
import { useLearning } from '../store/learning'
import { useSettingsDialog } from '../store/settings'
import { toast } from '../store/toasts'
import { taskProblemText } from '../workspace/problems'
import { Lamp } from './Lamp'

type Block = 'no_route' | 'family_missing' | 'compiler_family_unknown' | 'same_family'

/** R-AUD-06: the adversarial check of a claim, run by hand, with each challenge for you to decide. */
/** The server accepts a rebuttal of at most this many characters. */
const REBUTTAL_MAX = 500

export function RigorPanel({ doc, reload }: { doc: ClaimDoc; reload: () => Promise<unknown> }) {
  // Everything the panel remembers (folds, typed rebuttals, records on show) belongs to one claim: another claim starts afresh.
  return <Rigor key={doc.id} doc={doc} reload={reload} />
}

function Rigor({ doc, reload }: { doc: ClaimDoc; reload: () => Promise<unknown> }) {
  const { t } = useTranslation()
  // R-AUD-10: folded to one summary line; the challenges that still need a decision come first, the decided ones fold again below.
  const [expanded, setExpanded] = useState(false)
  const [showHandled, setShowHandled] = useState(false)
  const latest = useRef(doc)
  useEffect(() => {
    latest.current = doc
  })
  const [block, setBlock] = useState<Block | null>(null)
  const [warn, setWarn] = useState(false)
  // The warning is about a light that was not green; when the light turns green it no longer applies.
  const [light, setLight] = useState(doc.evidence_light)
  if (light !== doc.evidence_light) {
    setLight(doc.evidence_light)
    if (doc.evidence_light === 'green') setWarn(false)
  }
  const [busy, setBusy] = useState(false)
  // The challenge being archived, and the rebuttal typed so far (R-AUD-06: archiving needs one).
  const [archiving, setArchiving] = useState<string | null>(null)
  // What is typed is kept per challenge, so opening another one and coming back does not lose it.
  const [rebuttals, setRebuttals] = useState<Record<string, string>>({})
  // A reopened challenge asks first when the claim was already marked verified: reopening takes that mark away.
  const [reopening, setReopening] = useState<string | null>(null)
  const queue = useLearning((s) => s.queue)
  const rebuttal = archiving ? (rebuttals[archiving] ?? '') : ''
  const dropRebuttal = (id: string) =>
    setRebuttals((r) => {
      const next = { ...r }
      delete next[id]
      return next
    })
  const setRebuttal = (text: string) => archiving && setRebuttals((r) => ({ ...r, [archiving]: text }))
  const challenges = parseChallenges(claimSections(doc.body)['Pending challenges'])
  const open = challenges.filter((c) => c.state === 'open')
  const handled = challenges.filter((c) => c.state !== 'open')

  const run = async (confirm = false) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await window.sinter.claims.runRigor(doc.id, confirm)
      setBlock(r.outcome === 'blocked' ? (r.block ?? 'no_route') : null)
      setWarn(r.outcome === 'evidence_warning')
      if (r.outcome === 'done') setExpanded(true)
      if (r.outcome === 'done' && r.added === 0) toast({ tone: 'accent', title: t('claims.rigor.noneAdded') })
      if (r.outcome === 'failed' || r.outcome === 'discarded' || r.outcome === 'missing') toast({ tone: 'warn', title: t(`claims.rigor.outcome.${r.outcome}`), ...(r.problem ? { detail: taskProblemText(t, r.problem) } : {}) })
      await reload()
    } catch {
      toast({ tone: 'warn', title: t('claims.rigor.outcome.failed') })
    } finally {
      setBusy(false)
    }
  }
  // R-AUD-06: one decision at a time; a second press while the first is on its way would be sent with a hash that is already out of date.
  const [acting, setActing] = useState(false)
  const hasDraft = useDrafts((s) => !!s.claims[doc.id])
  const guarded = async <T,>(job: () => Promise<T>): Promise<T | undefined> => {
    if (acting) return undefined
    setActing(true)
    try {
      return await job()
    } catch {
      toast({ tone: 'warn', title: t('claims.actionFailed') })
      return undefined
    } finally {
      setActing(false)
    }
  }
  /** Resolves true when the decision was taken; on a conflict it says so and keeps whatever was typed. */
  const act = (challenge_id: string, action: 'question' | 'archive' | 'ignore', note?: string): Promise<boolean> =>
    guarded(async () => {
      const outcome = await window.sinter.claims.handleChallenge({ id: doc.id, hash: doc.hash, challenge_id, action, ...(note ? { note } : {}) })
      if (outcome === 'ok' && archiving === challenge_id) {
        // Decided another way while its rebuttal was being typed: that draft has no card left to belong to.
        setArchiving(null)
        dropRebuttal(challenge_id)
      }
      if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
      else if (action === 'question')
        toast({ tone: 'success', title: t('claims.rigor.queued'), action: { label: t('claims.rigor.viewQueue'), run: () => window.dispatchEvent(new Event('sinter:openQueue')) } })
      else if (action === 'ignore')
        toast({ tone: 'accent', title: t('claims.rigor.ignored'), action: { label: t('claims.rigor.undo'), run: () => void undo(challenge_id) } })
      await reload()
      return outcome === 'ok'
    }).then((ok) => ok === true)
  /** Undo of an ignore: the challenge is opened again, against the claim as it is by then. */
  const undo = (challenge_id: string) =>
    guarded(async () => {
      const outcome = await window.sinter.claims.handleChallenge({ id: doc.id, hash: latest.current.hash, challenge_id, action: 'reopen' })
      if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
      await reload()
    })
  const verify = () =>
    guarded(async () => {
      const outcome = await window.sinter.claims.markVerified({ id: doc.id, hash: doc.hash })
      if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.rigor.outcome.${outcome}`) })
      await reload()
    })

  return (
    <section className="p-3 rounded-lg border border-line-subtle space-y-2" data-testid="rigor-panel" aria-label={t('claims.rigor.title')}>
      {hasDraft && <p className="m-0 text-meta text-fg-3" data-testid="rigor-draft-note">{t('audit.draftNote')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="inline-flex items-center gap-1 font-semibold text-ui" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
          {expanded ? <ChevronDown className="w-3.5 h-3.5 text-fg-3" aria-hidden /> : <ChevronRight className="w-3.5 h-3.5 text-fg-3" aria-hidden />}
          {t('claims.rigor.title')}
        </button>
        <Lamp kind="rigor" value={doc.rigor_light} />
        {challenges.length > 0 && (
          <span className="text-meta text-fg-2" data-testid="rigor-summary">
            {t('claims.rigor.summary', { open: open.length, handled: handled.length })}
          </span>
        )}
        <span className="flex-1" />
        <button className="l-btn l-btn-sm" disabled={busy} aria-busy={busy} onClick={() => void run()}>
          {t(busy ? 'claims.rigor.running' : 'claims.rigor.run')}
        </button>
      </div>
      {expanded && <p className="text-meta text-fg-2">{t('claims.rigor.help')}</p>}
      {block && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-exploring bg-ink/[0.04] text-dense" data-testid="rigor-blocked">
          {t(`claims.rigor.block.${block}`)}
          <button className="l-btn l-btn-sm ml-2" onClick={() => useSettingsDialog.getState().show(block === 'compiler_family_unknown' ? 'wiki_compiler' : 'adversarial_auditor')}>
            {t('settings.open')}
          </button>
        </div>
      )}
      {warn && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-exploring bg-ink/[0.04] text-dense space-y-1" data-testid="rigor-warning">
          <div>{t('claims.rigor.evidenceWarning')}</div>
          <button className="l-btn l-btn-sm" disabled={busy} onClick={() => void run(true)}>
            {t('claims.rigor.runAnyway')}
          </button>
        </div>
      )}
      {expanded && (
      <ul className="space-y-1.5">
        {[...open, ...(showHandled ? handled : [])].map((c) => (
          <li key={c.id} className="p-2 rounded border border-line-subtle text-dense" data-testid="challenge">
            <div className="flex items-center gap-2 text-meta">
              <b>{t(`claims.rigor.kind.${c.kind}`)}</b>
              <span className="px-1.5 rounded-full border border-line-subtle">{t(`claims.rigor.state.${c.state}`)}</span>
            {c.state === 'queued' && (queue.some((q) => q.challenge_id === c.id) ? (
              <button type="button" className="underline text-meta" onClick={() => window.dispatchEvent(new Event('sinter:openQueue'))}>
                {t('claims.rigor.viewQueue')}
              </button>
            ) : (
              // Marked as sent but no question stands for it: it can be opened again.
              <button type="button" className="underline text-meta" disabled={acting} onClick={() => void undo(c.id)}>
                {t('reopenChallenge')}
              </button>
            ))}
            </div>
            <div className="my-1">{c.text}</div>
            {c.note && <div className="text-meta text-fg-2">{t(c.state === 'open' ? 'claims.rigor.lastRebuttal' : 'claims.rigor.rebuttal')}: {c.note}</div>}
            {c.state === 'open' && archiving === c.id && (
              <div className="mb-2 space-y-1.5" data-testid="rebuttal">
                <textarea
                  autoFocus
                  className="l-input min-h-14"
                  aria-label={t('claims.rigor.rebuttalPrompt')}
                  placeholder={t('claims.rigor.rebuttalPrompt')}
                  value={rebuttal}
                  maxLength={REBUTTAL_MAX}
                  aria-describedby={`rebuttal-count-${c.id}`}
                  onChange={(e) => setRebuttal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setArchiving(null)
                    }
                    // Enter breaks the line; ⌘Enter (Ctrl+Enter) sends.
                    if (e.key === 'Enter' && isMod(e) && !e.nativeEvent.isComposing && rebuttal.trim() && !acting) {
                      e.preventDefault()
                      void act(c.id, 'archive', rebuttal.trim()).then((ok) => {
                        if (!ok) return
                        setArchiving(null)
                        dropRebuttal(c.id)
                      })
                    }
                  }}
                />
                <div className="flex justify-end items-center gap-1.5">
                  <span id={`rebuttal-count-${c.id}`} className="mr-auto text-meta text-fg-3 font-mono-num">{rebuttal.length}/{REBUTTAL_MAX}</span>
                  <button className="l-btn l-btn-subtle l-btn-sm" onClick={() => setArchiving(null)}>
                    {t('settings.cancel')}
                  </button>
                  <button className="l-btn l-btn-primary l-btn-sm" disabled={!rebuttal.trim() || acting} onClick={() =>
                      void act(c.id, 'archive', rebuttal.trim()).then((ok) => {
                        if (!ok) return
                        setArchiving(null)
                        dropRebuttal(c.id)
                      })
                    }
                  >
                    {t('claims.rigor.archive')}
                  </button>
                </div>
              </div>
            )}
            {(c.state === 'archived' || c.state === 'ignored') && (reopening === c.id ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-meta" data-testid="reopen-confirm" onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                e.stopPropagation()
                setReopening(null)
              }}>
                <span className="text-fg-2">{t('claims.rigor.reopenVerified')}</span>
                <button className="l-btn l-btn-sm" disabled={acting} onClick={() => (setReopening(null), void undo(c.id))}>{t('reopenChallenge')}</button>
                <button className="l-btn l-btn-subtle l-btn-sm" autoFocus onClick={() => setReopening(null)}>{t('settings.cancel')}</button>
              </div>
            ) : (
              <button className="l-btn l-btn-sm" disabled={acting} onClick={() => (doc.rigor_light === 'verified' ? setReopening(c.id) : void undo(c.id))}>{t('reopenChallenge')}</button>
            ))}
            {c.state === 'open' && (
              <div className="flex gap-2">
                <button className="l-btn l-btn-subtle l-btn-sm" disabled={acting} onClick={() => void act(c.id, 'question')}>
                  {t('claims.rigor.toQuestion')}
                </button>
                {archiving !== c.id && <button disabled={acting} className="l-btn l-btn-subtle l-btn-sm" onClick={() => {
                  // What was written when it was archived before is offered again, not lost.
                  if (c.note) setRebuttals((r) => (r[c.id] === undefined ? { ...r, [c.id]: c.note } : r))
                  setArchiving(c.id)
                }}>
                  {t('claims.rigor.archive')}
                </button>}
                <button className="l-btn l-btn-subtle l-btn-sm" disabled={acting} onClick={() => void act(c.id, 'ignore')}>
                  {t('claims.rigor.ignore')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      )}
      {expanded && handled.length > 0 && (
        <button type="button" className="text-meta text-accent-soft" aria-expanded={showHandled} onClick={() => setShowHandled((v) => !v)}>
          {t(showHandled ? 'claims.rigor.hideHandled' : 'claims.rigor.showHandled', { count: handled.length })}
        </button>
      )}
      {expanded && challenges.length > 0 && (
        <div className="flex items-center gap-3 text-meta text-fg-2">
          <span>{t('claims.rigor.verifyHint')}</span>
          <span className="flex-1" />
          <button className="l-btn l-btn-sm" disabled={open.length > 0 || doc.rigor_light === 'verified' || acting} onClick={() => void verify()}>
            {t('claims.rigor.verify')}
          </button>
        </div>
      )}
    </section>
  )
}

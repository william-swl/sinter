import { isMod } from '../../shared/shortcuts'
import { openWeb } from '../browser/BrowserTab'
import { nested } from './nesting'
import { useTranslation } from 'react-i18next'
import { Archive, ArchiveRestore, MoreHorizontal, Pin, PinOff } from 'lucide-react'
import { FilterPill } from '../ui/Switch'
import { useClaimDraft } from '../claims/draft'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { toast } from '../store/toasts'
import { useNewQuestion } from '../store/newQuestion'
import { menuProps } from '../ui/menu'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

/** R-Q-09: type a question straight into the queue. */
function NewQuestion() {
  const { t } = useTranslation()
  const open = useNewQuestion((s) => s.open)
  const setOpen = useNewQuestion((s) => s.setOpen)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const concepts = useWorkspace((s) => s.view?.concepts) ?? []
  const here = useLearning((s) => (s.active?.data === 'concept' ? s.active.id : s.active?.data === 'chat' ? (s.sessions[s.active.id]?.conceptId ?? '') : ''))
  // R-Q-11: the concept being read, or the one the open session belongs to, unless the reader picks another.
  const [picked, setPicked] = useState<string | null>(null)
  const concept = picked ?? (concepts.some((c) => c.id === here) ? here : '')
  // R-Q-11: the form always opens following what is being read; a choice made for one question is not kept for the next.
  const close = () => {
    setPicked(null)
    setText('')
    setOpen(false)
  }
  const submit = async () => {
    const question = text.trim()
    if (!question || busy) return
    setBusy(true)
    try {
      const item = await window.sinter.queue.add(question, concept || null)
      toast({ tone: 'success', title: t('queue.added'), detail: item.question })
      close()
    } catch {
      toast({ tone: 'warn', title: t('queue.addFailed') })
    } finally {
      setBusy(false)
    }
  }
  if (!open)
    return (
      <button className="l-btn w-full justify-center" onClick={() => setOpen(true)}>
        {t('queue.newQuestion')}
      </button>
    )
  return (
    <div className="rounded-lg border border-line-accent bg-canvas p-2.5 space-y-2" data-testid="new-question">
      <input
        autoFocus
        aria-label={t('queue.newPlaceholder')}
        placeholder={t('queue.newPlaceholder')}
        value={text}
        maxLength={500}
        readOnly={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void submit()
          }
          if (!busy && e.key === 'Escape') close()
        }}
        className="w-full bg-transparent text-fg placeholder:text-fg-2 outline-none"
      />
      <div className="flex items-center gap-1.5">
        <label className="text-meta text-fg-3 shrink-0" htmlFor="new-question-concept">
          {t('queue.conceptLabel')}
        </label>
        <select id="new-question-concept" className="l-select !mt-0 !h-6 min-w-0 flex-1" value={concept} onChange={(e) => setPicked(e.target.value)}>
          <option value="">{t('queue.general')}</option>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>
      {!concept && <p className="text-meta text-fg-3">{t('queue.unassignedHint')}</p>}
      <div className="flex justify-end gap-1.5">
        <button className="l-btn l-btn-subtle px-2" disabled={busy} onClick={() => close()}>
          {t('settings.cancel')}
        </button>
        <button className="l-btn l-btn-primary px-3" disabled={!text.trim() || busy} onClick={() => void submit()}>
          {t('queue.addQuestion')}
        </button>
      </div>
    </div>
  )
}

/** The card's less common actions behind one ⋯ button; it closes on a click elsewhere, on Escape, and after a choice. */
function CardMenu({ label, disabled, children }: { label: string; disabled?: boolean; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const [up, setUp] = useState(false)
  // Near the bottom of the window the menu opens upward instead of being cut off.
  useLayoutEffect(() => {
    if (open && box.current) setUp(window.innerHeight - box.current.getBoundingClientRect().bottom < 200)
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open])
  return (
    <span ref={box} className="relative">
      <button type="button" className="l-btn" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={13} />
      </button>
      {open && (
        <div {...menuProps(() => setOpen(false))} role="menu" className={`absolute right-0 z-30 min-w-40 p-1 rounded-lg soft-modal border border-line ${up ? 'bottom-7' : 'top-7'}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  )
}

/** "Inherited from the parent conversation": the summary it carries is shown on hover or focus. */
function Inherited({ summary, final }: { summary: string; final: boolean }) {
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  const tipId = useId()
  return (
    <span className="relative" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      <button type="button" className="text-meta text-fg-2 hover:text-fg" onFocus={() => setShow(true)} onBlur={() => setShow(false)} aria-describedby={show ? tipId : undefined}>
        {t('queue.inherited')}
      </button>
      {show && (
        // The card touches the mark (padding bridges the gap), so moving the pointer up onto it does not close it.
        <span id={tipId} role="tooltip" className="absolute left-0 bottom-full pb-1 z-30 w-60 whitespace-normal">
          <span className="block p-2 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)] text-xs leading-snug text-fg-2">
          <span className="block font-medium text-fg-body">{t(final ? 'queue.final' : 'queue.temp')}</span>
          {summary || t('queue.noSummary')}
          </span>
        </span>
      )}
    </span>
  )
}

type StatusFilter = 'all' | 'open' | 'suspected_resolved' | 'resolved'

export function QueueView() {
  const { t } = useTranslation()
  // Questions whose session is being opened: a second click on the same one does nothing (R-Q-09).
  const [opening, setOpening] = useState<Set<string>>(new Set())
  const queue = useLearning((s) => s.queue)
  const filter = useLearning((s) => s.queueFilter)
  const concepts = useWorkspace((s) => s.view?.concepts)
  const claims = useWorkspace((s) => s.view?.claims)
  // R-Q-10: the question being reworded, and the one asking to be deleted.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // R-Q-12: search and a status filter narrow the list; answered questions fold away until asked for.
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [showResolved, setShowResolved] = useState(false)
  // One change to a question at a time per question; a failure is said out loud.
  const [working, setWorking] = useState<Set<string>>(new Set())
  const act = async (id: string, job: () => Promise<unknown>) => {
    if (working.has(id)) return
    setWorking((s) => new Set(s).add(id))
    try {
      await job()
    } catch {
      toast({ tone: 'warn', title: t('queue.actionFailed') })
    } finally {
      setWorking((s) => {
        const next = new Set(s)
        next.delete(id)
        return next
      })
    }
  }
  const saveEdit = async (id: string, text: string) => {
    if (saving) return
    setSaving(true)
    try {
      await window.sinter.queue.reword(id, text)
      setEditing(null)
    } catch (e) {
      toast({ tone: 'warn', title: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    } finally {
      setSaving(false)
    }
  }
  // A delete in flight: the buttons wait, so a second press cannot ask again about a question that is already going.
  const [deletingBusy, setDeletingBusy] = useState(false)
  const removeQuestion = async (id: string) => {
    if (deletingBusy) return
    setDeletingBusy(true)
    try {
      await window.sinter.queue.delete(id)
      setDeleting((now) => (now === id ? null : now))
    } catch (e) {
      toast({ tone: 'warn', title: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    } finally {
      setDeletingBusy(false)
    }
  }
  const groups = new Map<string | null, typeof queue>()
  const needle = query.trim().toLowerCase()
  const matches = (q: (typeof queue)[number]) =>
    (!needle || q.question.toLowerCase().includes(needle)) && (status === 'all' ? true : status === 'open' ? q.status === 'open' || q.status === 'exploring' : q.status === status)
  let hiddenResolved = 0
  for (const q of queue) {
    if (q.archived !== (filter === 'archived')) continue
    if (!matches(q)) continue
    // Answered questions stay out of the way until the resolved pill (or the fold below) asks for them.
    if (q.status === 'resolved' && filter === 'active' && status !== 'resolved' && !showResolved && !needle) {
      hiddenResolved++
      continue
    }
    const items = groups.get(q.parent_concept_id) ?? []
    items.push(q)
    groups.set(q.parent_concept_id, items)
  }
  const api = window.sinter.queue
  return (
    <div className="p-2 space-y-3 text-ui">
      <NewQuestion />
      <div className="flex gap-1">
        {(['active', 'archived'] as const).map((f) => (
          <button
            key={f}
            className="l-btn px-2 aria-pressed:bg-ink/10"
            aria-pressed={filter === f}
            onClick={() => useLearning.getState().setFilter(f)}
          >
            {t('queue.' + f)}
          </button>
        ))}
      </div>
      <div className="relative">
        <input
          className="l-input !mt-0 pr-7"
          aria-label={t('queue.search')}
          placeholder={t('queue.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation()
              setQuery('')
            }
          }}
        />
        {query && (
          <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg" aria-label={t('left.clearFilter')} onClick={() => setQuery('')}>
            ×
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('queue.statusFilter')}>
        {(['all', 'open', 'suspected_resolved', 'resolved'] as const).map((f) => (
          <FilterPill key={f} pressed={status === f} onClick={() => setStatus(f)}>
            {t(`queue.filter_${f}`)}
          </FilterPill>
        ))}
      </div>
      {!groups.size && <div className="p-6 text-center text-fg-3">{needle || status !== 'all' ? t('desk.noResults') : hiddenResolved > 0 ? t('queue.noneOpen') : t('right.queueEmpty')}</div>}
      {Array.from(groups, ([id, items]) => (
        <section key={id ?? ''} className="space-y-2">
          <h3 className="text-meta text-fg-2 truncate">
            {concepts?.find((c) => c.id === id)?.title ?? (id ? t('queue.deletedConcept') : t('queue.general'))} · {items.length}
          </h3>
          {nested(
            items.sort(
              (a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.status === 'suspected_resolved') - Number(a.status === 'suspected_resolved')
            )
          ).map(({ q, depth }) => {
            const PinIcon = q.pinned ? PinOff : Pin
            const ArchiveIcon = q.archived ? ArchiveRestore : Archive
            const evidence = q.suspected_evidence
            const isOpening = opening.has(q.id)
            const explore = async () => {
              // A question that is being deleted (or asked about deleting) is not opened.
              if (opening.has(q.id) || deleting === q.id || editing?.id === q.id) return
              setOpening((s) => new Set(s).add(q.id))
              try {
                await useLearning.getState().explore(q.id)
              } catch {
                toast({ tone: 'warn', title: t('exploreFailed') })
              } finally {
                setOpening((s) => {
                  const next = new Set(s)
                  next.delete(q.id)
                  return next
                })
              }
            }
            return (
              <article
                key={q.id}
                style={{ marginLeft: Math.min(4, depth) * 12 }}
                tabIndex={0}
                onKeyDown={(e) => {
                  // Esc on the delete question takes it back (unless the delete is already on its way), and only that.
                  if (e.key === 'Escape' && deleting === q.id && !deletingBusy) {
                    e.stopPropagation()
                    return setDeleting(null)
                  }
                  // Keys typed into the reword box are the box's own; they never start an exploration.
                  if (editing?.id === q.id) return
                  if (isMod(e) && e.key === 'Enter' && q.status !== 'resolved') {
                    e.preventDefault()
                    void explore()
                  }
                }}
                onDoubleClick={(e) => {
                  // A double click on the card itself starts the exploration; one inside a box or on a button keeps its own meaning.
                  if (e.target instanceof HTMLElement && e.target.closest('button, input, select, textarea, a')) return
                  // Double-clicking text selects a word to copy; that is not a request to open the question.
                  if ((window.getSelection()?.toString() ?? '').trim() || (e.target instanceof HTMLElement && e.target.closest('.select-text'))) return
                  if (q.status !== 'resolved' && editing?.id !== q.id) void explore()
                }}
                className="reveal-host rounded-lg border border-line bg-canvas p-2.5 space-y-2 break-words"
              >
                <div className="flex items-center gap-1">
                  <span className="text-meta mr-auto rounded bg-ink/5 px-1.5">{t('queue.' + q.status)}</span>
                  <button
                    className={`l-btn ${q.pinned ? '' : 'reveal'}`}
                    aria-label={t(q.pinned ? 'queue.unpin' : 'queue.pin')}
                    disabled={working.has(q.id) || editing?.id === q.id}
                    onClick={() => void act(q.id, () => api.setFlags(q.id, { pinned: !q.pinned }))}
                  >
                    <PinIcon size={13} />
                  </button>
                  <CardMenu label={t('queue.more')} disabled={editing?.id === q.id || deleting === q.id}>
                    {(close) => (
                      <>
                        {q.source === 'manual' && q.status === 'open' && editing?.id !== q.id && (
                          <>
                            <button type="button" role="menuitem" className="l-row w-full text-left" disabled={!!editing && editing.id !== q.id} title={editing && editing.id !== q.id ? t('queue.finishEdit') : undefined} onClick={() => (close(), setEditing({ id: q.id, text: q.question }), setDeleting(null))}>
                              {t('queue.edit')}
                            </button>
                            <button type="button" role="menuitem" className="l-row w-full text-left text-danger" disabled={deletingBusy} onClick={() => (close(), setDeleting(q.id))}>
                              {t('queue.delete')}
                            </button>
                          </>
                        )}
                        {q.status !== 'resolved' && concepts && (
                          <label className="block px-2 py-1 text-meta text-fg-3">
                            {t('queue.rebind')}
                            <select
                              className="l-select !mt-0.5"
                              aria-label={t('queue.rebind')}
                              value={q.parent_concept_id ?? ''}
                              disabled={working.has(q.id) || editing?.id === q.id}
                              onChange={(e) => {
                                close()
                                // One change at a time like the other card actions; the reason for a refusal is still shown.
                                void act(q.id, () => api.setConcept(q.id, e.target.value || null).catch((err: Error) => toast({ tone: 'warn', title: err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })))
                              }}
                            >
                              <option value="">{t('queue.general')}</option>
                              {q.parent_concept_id && !concepts.some((c) => c.id === q.parent_concept_id) && <option value={q.parent_concept_id}>{t('queue.deletedConcept')}</option>}
                              {concepts.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.title}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className="l-row w-full text-left"
                          disabled={working.has(q.id) || editing?.id === q.id}
                          onClick={() => (close(), void act(q.id, () => api.setFlags(q.id, { archived: !q.archived })))}
                        >
                          <ArchiveIcon size={13} />
                          {t(q.archived ? 'queue.restore' : 'queue.archive')}
                        </button>
                      </>
                    )}
                  </CardMenu>
                </div>
                {editing?.id === q.id ? (
                  <div className="space-y-1.5" data-testid="question-edit">
                    <input
                      autoFocus
                      className="l-input !mt-0"
                      aria-label={t('queue.edit')}
                      value={editing.text}
                      maxLength={500}
                      onChange={(e) => setEditing({ id: q.id, text: e.target.value })}
                      disabled={saving}
                      onKeyDown={(e) => {
                        // The box keeps its keys: Escape cancels only this edit, and ⌘Enter does not reach the card around it.
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          // A save on its way is not taken back by the key.
                          if (!saving) setEditing(null)
                        }
                        if (e.key === 'Enter' && isMod(e)) e.stopPropagation()
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && editing.text.trim()) void saveEdit(q.id, editing.text)
                      }}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button className="l-btn l-btn-subtle l-btn-sm" disabled={saving} onClick={() => setEditing(null)}>
                        {t('settings.cancel')}
                      </button>
                      <button className="l-btn l-btn-primary l-btn-sm" disabled={!editing.text.trim() || saving} aria-busy={saving} onClick={() => void saveEdit(q.id, editing.text)}>
                        {t('desk.save')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="select-text">{q.question}</p>
                )}
                {deleting === q.id && (
                  <div className="flex items-center justify-between gap-2 text-meta text-danger" role="alert" data-testid="question-delete">
                    <span>{t('queue.deleteAsk')}</span>
                    <span className="flex gap-1.5">
                      <button className="l-btn l-btn-danger l-btn-sm" disabled={deletingBusy} aria-busy={deletingBusy} onClick={() => void removeQuestion(q.id)}>
                        {t('queue.delete')}
                      </button>
                      <button className="l-btn l-btn-subtle l-btn-sm" autoFocus disabled={deletingBusy} onClick={() => setDeleting(null)}>
                        {t('settings.cancel')}
                      </button>
                    </span>
                  </div>
                )}
                {q.source === 'claim_challenge' && q.source_ref && (
                  <div className="flex flex-wrap items-center gap-2 text-meta" data-testid="challenge-badge">
                    <span className="px-1.5 rounded bg-ink/5 border border-ink/10">{t('claims.queue.challenge')}</span>
                    {q.impact && <span>{t('claims.queue.impact', { level: t(`claims.queue.level.${q.impact}`) })}</span>}
                    {q.conflict_flag && <span className="text-review">{t('claims.queue.conflict')}</span>}
                    <button
                      className="text-accent-soft"
                      onClick={() => {
                        const id = q.source_ref!.id_or_url
                        useLearning.getState().show({ id, title: claims?.find((c) => c.id === id)?.title ?? id, data: 'claim' })
                      }}
                    >
                      {t('claims.list.open')} ↗
                    </button>
                  </div>
                )}
                {q.source_ref?.type === 'browser' && (
                  <button className="text-meta text-accent-soft truncate max-w-full" onClick={() => openWeb(q.source_ref!.id_or_url)}>
                    {q.source_ref.id_or_url} ↗
                  </button>
                )}
                {q.parent_session_id && (
                  <button className="text-meta text-accent-soft" onClick={() => void useLearning.getState().openSession(q.parent_session_id!)}>
                    {t('desk.parent')} ↗
                  </button>
                )}
                {q.status === 'suspected_resolved' && (
                  <div className="rounded bg-exploring/10 p-2">
                    {evidence && (
                      <p className="select-text">
                        {Math.round(evidence.confidence * 100)}% · {evidence.draft_answer}
                      </p>
                    )}
                    <div className="mt-2 flex gap-2">
                      <button className="l-btn px-2 text-mastered" disabled={working.has(q.id)} onClick={() => void act(q.id, () => api.confirm(q.id))}>
                        {t('queue.confirm')}
                      </button>
                      <button className="l-btn px-2" disabled={working.has(q.id)} onClick={() => void act(q.id, () => api.reject(q.id))}>
                        {t('queue.reject')}
                      </button>
                    </div>
                  </div>
                )}
                {q.status === 'resolved' && (
                  <div className="border-t border-line-subtle pt-1 text-meta">
                    <button
                      className="l-btn text-accent-soft"
                      onClick={() => useClaimDraft.getState().open({ origin: 'question', text: [q.question, evidence?.draft_answer].filter(Boolean).join('\n\n').slice(0, 8000) })}
                    >
                      {t('claims.draft.action')}
                    </button>
                  </div>
                )}
                {q.status !== 'resolved' && (
                  <div className="flex items-center justify-between border-t border-line-subtle pt-1 text-meta">
                    <span>{q.parent_session_id && <Inherited summary={q.parent_summary} final={!!q.parent_summary_finalized} />}</span>
                    <button className="l-btn text-accent-soft" disabled={isOpening || deleting === q.id || editing?.id === q.id} aria-busy={isOpening} onClick={() => void explore()}>
                      {isOpening ? t('queue.opening') : `${t('queue.explore')} ↗`}
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </section>
      ))}
      {hiddenResolved > 0 && (
        <button type="button" className="text-meta text-accent-soft" onClick={() => setShowResolved(true)}>
          {t('queue.showResolved', { count: hiddenResolved })}
        </button>
      )}
      {showResolved && filter === 'active' && status !== 'resolved' && !needle && (
        <button type="button" className="text-meta text-accent-soft" onClick={() => setShowResolved(false)}>
          {t('queue.hideResolved')}
        </button>
      )}
    </div>
  )
}

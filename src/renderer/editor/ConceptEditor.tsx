import { ChevronRight, MoreHorizontal } from 'lucide-react'
import { isMod, modLabel } from '../../shared/shortcuts'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Note } from '../../shared/desktop'
import { CONCEPT_STATUSES } from '../../shared/schema'
import { EvidencePanel } from '../claims/EvidencePanel'
import { RichText } from '../chat/RichText'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { ConfirmDelete } from '../ui/ConfirmDelete'
import { menuProps } from '../ui/menu'
import { Modal } from '../ui/Modal'
import { Autosave } from './Autosave'
import { MarkdownEditor } from './MarkdownEditor'
import { useFindHighlight } from '../ui/highlight'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import type { Citation } from '../../shared/workspace'
import { commit, discard, draftTitle, useDrafts } from './drafts'
import { ConflictBar, RelatedRaw, useCitations, useTitleFocus } from './shared'
import { Backlinks, ReadRelated } from './Backlinks'

export function DraftPrompt() {
  const { t } = useTranslation()
  const prompt = useDrafts((s) => s.confirm)
  const root = useWorkspace((s) => s.view?.root)
  const [saving, setSaving] = useState(false)
  // Progress belongs to the prompt it was made in, and survives a retry after a failure.
  const [progress, setProgress] = useState<{ prompt: typeof prompt; n: number }>()
  const [failure, setFailure] = useState<{ prompt: typeof prompt; id: string; reason: 'title' | 'write' }>()
  // What is still unsaved: an item that was saved before a later one failed is no longer listed.
  const notes = useDrafts((s) => s.notes)
  const claims = useDrafts((s) => s.claims)
  const unsaved = prompt ? prompt.ids.filter((id) => notes[id] || claims[id]) : []
  if (!prompt || !root) return null
  const saved = progress?.prompt === prompt ? progress.n : 0
  const failed = failure?.prompt === prompt ? failure.id : undefined
  const save = async () => {
    if (saving) return
    setSaving(true)
    let done = saved
    try {
      for (const id of prompt.ids) {
        const { notes, claims } = useDrafts.getState()
        const note = notes[id]
        const claim = claims[id]
        if (!note && !claim) continue
        // Another workspace may be open by the time a save returns: nothing is dropped or counted for it.
        const here = () => useWorkspace.getState().view?.root === root
        try {
          if (!(note ?? claim)?.title.trim()) return setFailure({ prompt, id, reason: 'title' })
          if (note && !(await commit(root, { kind: 'edit', note }))) return setFailure({ prompt, id, reason: 'write' })
          if (claim) {
            const outcome = await window.sinter.claims.update(claim)
            if (outcome !== 'ok') {
              toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
              return setFailure({ prompt, id, reason: 'write' })
            }
          }
          // Another workspace is open now: the question about this one's drafts is over, and must not hold every later guard.
          if (!here()) return void (useDrafts.getState().confirm === prompt && prompt.done(false))
          // Only the text that was written is let go; a draft typed into meanwhile is still unsaved.
          const now = useDrafts.getState()
          if (now.notes[id] === note && now.claims[id] === claim) discard([id])
          setProgress({ prompt, n: ++done })
        } catch {
          toast({ tone: 'warn', title: t('desk.saveFailedToast', { name: draftTitle(id) }) })
          return setFailure({ prompt, id, reason: 'write' })
        }
      }
      // Text typed into a draft while it was being saved is unsaved: the person stays where they are instead of losing it.
      const left = useDrafts.getState()
      prompt.done(!prompt.ids.some((id) => left.notes[id] || left.claims[id]))
    } finally {
      setSaving(false)
    }
  }
  const goto = (id: string) => {
    prompt.done(false)
    useLearning.getState().show({ id, title: draftTitle(id), data: useDrafts.getState().claims[id] ? 'claim' : 'concept' })
    useDrafts.setState({ focus: id })
  }
  return (
    // Enter on a missing title takes you to the draft that needs it: saving again would only fail the same way.
    <Modal title={t('desk.dirty')} width="w-[440px]" onClose={() => !saving && prompt.done(false)} onConfirm={() => (failed && failure?.reason === 'title' ? goto(failed) : void save())}>
      {failed && <div role="alert" className="text-danger">{t(failure?.reason === 'title' ? 'desk.draftNeedsTitle' : 'desk.saveFailedToast', { name: draftTitle(failed) })}
        {saved > 0 && <span> {t('desk.draftPartial', { done: saved, total: prompt.ids.filter((id) => notes[id] || claims[id]).length + saved })}</span>}
        <button className="l-btn l-btn-sm" disabled={saving} onClick={() => goto(failed)}>{t('gotoDraft')}</button></div>}
      <p className="m-0 text-fg-body">{unsaved.map((id) => draftTitle(id)).join(', ')}</p>
      <div className="flex gap-2 mt-4 justify-end">
        <button className="l-btn l-btn-subtle px-3" disabled={saving} onClick={() => prompt.done(false)}>
          {t('desk.cancel')}
        </button>
        <button className="l-btn l-btn-danger px-3" disabled={saving} onClick={() => prompt.done(true)}>
          {t('desk.discard')}
        </button>
        <button className="l-btn l-btn-primary px-3" autoFocus disabled={saving} aria-busy={saving} onClick={() => void save()}>
          {t('desk.save')}
        </button>
      </div>
    </Modal>
  )
}
export function ConceptEditor({ id }: { id: string }) {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [disk, setDisk] = useState<Note | null>()
  // Why `disk` is null: the concept is gone, or it exists but could not be read this time (and may be read again).
  const [readFailed, setReadFailed] = useState(false)
  const draft = useDrafts((s) => s.notes[id])
  // R-DESK-06: concepts open for reading; a draft in progress reopens in the editor.
  const titleField = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'read' | 'edit'>(draft ? 'edit' : 'read')
  useTitleFocus(id, setMode, titleField)
  // One save at a time: a second press would send the old hash again and report a conflict that is not there.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  // R-DESK-26: what was written moments ago says "Saved" for a short while; a menu offers the rare actions.
  const [justSaved, setJustSaved] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuBox = useRef<HTMLSpanElement>(null)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (savedTimer.current && clearTimeout(savedTimer.current)), [])
  // The ⋯ menu closes on a click elsewhere or Escape (not when the pointer merely leaves it).
  useEffect(() => {
    if (!menu) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuBox.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [menu])
  const [deleting, setDeleting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    void window.sinter.note(view.root, id).then(
      (n) => {
        if (!active) return
        setReadFailed(false)
        setDisk(n)
      },
      (e: unknown) => {
        if (!active) return
        setReadFailed(!/Missing concept/.test(String((e as Error)?.message ?? e)))
        setDisk(null)
      }
    )
    return () => {
      active = false
    }
  }, [view, id, attempt])
  const note = draft ?? disk
  const citations = useCitations(note?.body ?? '', mode === 'read')
  const readRef = useRef<HTMLElement>(null)
  useFindHighlight(readRef, mode === 'read' && !!note, [note?.body], id)
  if (!note)
    return disk === null ? (
      <p className="p-4" role="alert">
        {t('desk.fail')}{' '}
        <button type="button" className="l-btn l-btn-sm" onClick={() => (setDisk(undefined), setAttempt((n) => n + 1))}>
          {t('desk.retry')}
        </button>
      </p>
    ) : (
      <p className="p-4">{t('desk.loading')}</p>
    )
  // The file was removed (or cannot be read) while this text was being written.
  const gone = !!draft && disk === null
  const conflict = !saving && draft && disk !== undefined && disk !== null && draft.hash !== disk.hash
  function patch(value: Partial<Note>) {
    if (!note) return
    // Two changes in one moment (a choice that sets two fields) each start from what the first one stored, not from what was drawn.
    const next = { ...(useDrafts.getState().notes[id] ?? note), ...value }
    // Typing the text back to what the file says leaves nothing unsaved.
    const same = disk && next.title === disk.title && next.parent_id === disk.parent_id && next.status === disk.status && next.body === disk.body && next.related_raw.join('\n') === disk.related_raw.join('\n')
    if (same && !conflict && !savingRef.current) discard([id])
    else useDrafts.setState((s) => ({ notes: { ...s.notes, [id]: next } }))
  }
  async function write(note: Note) {
    if (savingRef.current || !note.title.trim()) return
    savingRef.current = true
    setSaving(true)
    // The version this write starts from: an editor opened meanwhile (while only a status was being changed) began from the same one.
    const baseHash = note.hash
    try {
      if (await commit(view.root, { kind: 'edit', note })) {
        const doc = await window.sinter.note(view.root, id).catch(() => null)
        if (useWorkspace.getState().view?.root !== view.root) return
        // Saved, but the file could not be read back: what was typed stays (not thrown away for a version that may be the old one) and the person is told.
        if (!doc) return void toast({ tone: 'warn', title: t('desk.savedReadFailed') })
        setDisk(doc)
        const current = useDrafts.getState().notes[id]
        // Nothing was typed since this write began (compared on the text saved, not on a closure's older draft): the draft has been saved in full.
        if (current && current.title === note.title && current.body === note.body && current.parent_id === note.parent_id && current.status === note.status && current.related_raw.join('\n') === note.related_raw.join('\n')) discard([id])
        else if (current && current.hash === baseHash && doc.title === note.title && doc.body === note.body &&
          doc.parent_id === note.parent_id && doc.status === note.status && doc.related_raw.join('\n') === note.related_raw.join('\n')) {
          useDrafts.setState(s => ({ notes: { ...s.notes, [id]: { ...current, hash: doc.hash } } }))
        }
        setJustSaved(true)
        if (savedTimer.current) clearTimeout(savedTimer.current)
        savedTimer.current = setTimeout(() => setJustSaved(false), 1500)
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }
  const save = () => {
    if (draft && !draft.title.trim()) {
      toast({ tone: 'warn', title: t('requiredTitle') })
      setMode('edit')
      requestAnimationFrame(() => titleField.current?.focus())
      return
    }
    return (draft && !conflict && !gone ? write(draft) : undefined)
  }
  // R-DESK-06: keep my version on purpose: it is saved on top of whatever is on disk now, and the disk version stays in the history snapshot.
  const overwrite = () => (draft && disk ? write({ ...draft, hash: disk.hash }) : undefined)
  // Descendants cannot be a parent: they come right after it in the tree with a greater depth.
  const here = view.concepts.findIndex((c) => c.id === id)
  const below = new Set<string>()
  if (here >= 0) for (let i = here + 1; i < view.concepts.length && view.concepts[i]!.depth > view.concepts[here]!.depth; i++) below.add(view.concepts[i]!.id)
  // The chain of parents above this concept, from the top.
  const ancestors: typeof view.concepts = []
  for (let at = view.concepts.find((c) => c.id === id)?.parent_id; at && at !== 'root'; ) {
    const parent = view.concepts.find((c) => c.id === at)
    if (!parent || ancestors.includes(parent)) break
    ancestors.unshift(parent)
    at = parent.parent_id
  }
  const removeConcept = async () => {
    try {
      const outcome = await window.sinter.change(view.root, { kind: 'remove', id, hash: (disk ?? note).hash })
      if (outcome !== 'ok') return void toast({ tone: 'warn', title: t(`desk.removeFailed_${outcome}`, { defaultValue: t("desk.deleteFailed") }) })
      discard([id])
      useLearning.getState().dropTabs({ id })
      setDeleting(false)
    } catch {
      // The confirmation stays open, so another press tries again.
      toast({ tone: 'warn', title: t('desk.deleteFailed') })
    }
  }
  /** The status capsule changes the concept at once, from reading as well as from editing. */
  const setStatus = (status: Note['status']) => {
    if (status === note.status) return
    // Reading mode has no title field: an empty title is asked for in editing, as saving does.
    if (!note.title.trim()) {
      toast({ tone: 'warn', title: t('requiredTitle') })
      setMode('edit')
      requestAnimationFrame(() => titleField.current?.focus())
      return
    }
    if (draft) patch({ status })
    else void write({ ...note, status })
  }
  const openCitation = (c: Citation) => useLearning.getState().show({ id: sourceTabId(c.source, c.chunkId), title: sourceTabTitle(c.source, c.page), data: 'source' })
  return (
    <div
      className="h-full flex flex-col overflow-auto p-4 gap-3 text-ui"
      onKeyDown={(e) => {
        if (isMod(e) && e.key.toLowerCase() === 's' && (mode === 'edit' || draft)) {
          e.preventDefault()
          void save()
        }
      }}
    >
      <Autosave token={draft} enabled={!!draft && !conflict && !gone && !saving && !!draft.title.trim()} run={() => draft && void write(draft)} />
      <div className="flex items-center gap-2 min-h-7">
        <nav aria-label={t('desk.breadcrumb')} className="flex items-center gap-1 min-w-0 text-meta text-fg-2" data-testid="breadcrumb">
          {ancestors.length === 0 ? <span>{t('desk.root')}</span> : null}
          {ancestors.map((c, i) => (
            <span key={c.id} className="inline-flex items-center gap-1 min-w-0">
              {i > 0 && <ChevronRight className="w-3 h-3 shrink-0 text-fg-3" aria-hidden />}
              <button type="button" className="truncate max-w-32 hover:text-fg" onClick={() => useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' })}>
                {c.title}
              </button>
            </span>
          ))}
        </nav>
        <span className="flex-1" />
        {saving ? (
          <span className="text-meta text-fg-3" role="status">
            {t('desk.autosaving')}
          </span>
        ) : draft ? (
          <span className="text-meta text-exploring" data-testid="unsaved">
            {t('desk.unsaved')}
          </span>
        ) : justSaved ? (
          <span className="text-meta text-mastered" role="status" data-testid="autosaved">
            {t('desk.autosaved')}
          </span>
        ) : null}
        {draft && mode === 'read' && (
          <button className="l-btn l-btn-sm l-btn-primary" disabled={!!conflict || gone || saving} aria-busy={saving} onClick={() => void save()}>
            {t('desk.save')} {modLabel('S')}
          </button>
        )}
        <span className="inline-flex rounded-md border border-line overflow-hidden" role="group" aria-label={t('desk.mode')}>
          {(['read', 'edit'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className="px-3 py-0.5 aria-pressed:bg-[var(--bg-selected)]" onClick={() => setMode(m)}>
              {t('desk.' + m)}
            </button>
          ))}
        </span>
        <span ref={menuBox} className="relative">
          <button type="button" className="l-btn !px-1.5" aria-haspopup="menu" aria-expanded={menu} aria-label={t('desk.more')} title={t('desk.more')} onClick={() => setMenu((m) => !m)}>
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
          {menu && (
            <div {...menuProps(() => setMenu(false))} role="menu" className="absolute right-0 top-8 z-30 min-w-40 p-1 rounded-lg soft-modal border border-line">
              <button type="button" role="menuitem" className="l-row w-full text-left text-danger" onClick={() => (setMenu(false), setDeleting(true))}>
                {t('desk.deleteConcept')}
              </button>
            </div>
          )}
        </span>
      </div>
      {deleting && (
        <ConfirmDelete title={t('desk.deleteConceptTitle', { name: note.title })} onClose={() => setDeleting(false)} onConfirm={removeConcept}>
          <p>{t('desk.deleteConceptBody')}</p>
        </ConfirmDelete>
      )}
      {gone && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-danger bg-danger/5 text-dense flex flex-wrap items-center gap-2" data-testid="concept-gone">
          <span className="flex-1">{t(readFailed ? 'desk.readFailed' : 'desk.diskGone')}</span>
          {readFailed && (
            <button className="l-btn l-btn-sm" onClick={() => (setDisk(undefined), setAttempt((n) => n + 1))}>
              {t('desk.retry')}
            </button>
          )}
          <button
            className="l-btn l-btn-sm"
            onClick={() =>
              void navigator.clipboard.writeText(`# ${note.title}\n\n${note.body}`).then(
                () => toast({ tone: 'success', title: t('desk.copied') }),
                () => toast({ tone: 'warn', title: t('chat.copyFailed') })
              )
            }
          >
            {t('desk.copyText')}
          </button>
          <button className="l-btn l-btn-subtle l-btn-sm" onClick={() => discard([id])}>
            {t('desk.discard')}
          </button>
        </div>
      )}
      {conflict && disk && <ConflictBar disk={disk.body} mine={note.body} facts={[{ label: t('desk.fieldTitle'), disk: disk.title, mine: note.title }, { label: t('desk.fieldParent'), disk: disk.parent_id, mine: note.parent_id }, { label: t('desk.fieldStatus'), disk: disk.status, mine: note.status }, { label: t('desk.fieldRelated'), disk: disk.related_raw.join(', '), mine: note.related_raw.join(', ') }]} onOverwrite={() => void overwrite()} onDiscard={() => discard([id])} />}
      {mode === 'read' ? (
        <article ref={readRef} className="select-text" data-testid="concept-read">
          <div className="flex items-start gap-3 mb-2">
            <h1 className="flex-1 text-display font-semibold text-fg">{note.title.trim() || t('requiredTitle')}</h1>
            <select className="l-select !mt-1 !w-auto !py-0.5 !rounded-full text-meta" aria-label={t('desk.status')} disabled={!!conflict || gone || saving} value={note.status} onChange={(e) => setStatus(e.target.value as Note['status'])}>
              {CONCEPT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {t('desk.' + st)}
                </option>
              ))}
            </select>
          </div>
          <div className="text-body leading-[1.7] text-fg-body">
            <RichText text={note.body} citations={citations} onCitation={openCitation} />
          </div>
          <div className="mt-4 space-y-3">
            <ReadRelated concepts={[]} raw={note.related_raw} />
            <Backlinks conceptId={id} />
          </div>
        </article>
      ) : (
        <>
          <label className="block text-meta text-fg-2">
            {t('desk.title')}
            <input ref={titleField} className="l-input font-semibold text-body" value={note.title} aria-invalid={!note.title.trim() || undefined} onChange={(e) => patch({ title: e.target.value })} />
            {!note.title.trim() && (
              <span className="block mt-0.5 text-meta text-danger" role="alert">
                {t('desk.titleRequired')}
              </span>
            )}
          </label>
          <div className="flex gap-3 flex-wrap">
            <label className="text-meta text-fg-2">
              {t('desk.parentId')}
              <select className="l-select !w-auto" value={note.parent_id} onChange={(e) => patch({ parent_id: e.target.value })}>
                <option value="root">{t('desk.root')}</option>
                {/* A parent that was deleted is shown as such, not as the root it is not. */}
                {note.parent_id !== 'root' && !view.concepts.some((c) => c.id === note.parent_id) && <option value={note.parent_id}>{t('queue.deletedConcept')}</option>}
                {view.concepts
                  .filter((c) => c.id !== id && !below.has(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {'\u00A0\u00A0'.repeat(c.depth) + c.title}
                    </option>
                  ))}
              </select>
            </label>
            <label className="text-meta text-fg-2">
              {t('desk.status')}
              <select className="l-select !w-auto" value={note.status} onChange={(e) => patch({ status: e.target.value as Note['status'] })}>
                {CONCEPT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {t('desk.' + st)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <RelatedRaw value={note.related_raw} files={view.raw.map((f) => f.file)} onChange={(related_raw) => patch({ related_raw })} />
          <MarkdownEditor value={note.body} onChange={(body) => patch({ body })} onCitation={openCitation} />
          <button className="l-btn l-btn-primary self-end px-3" disabled={!draft || !!conflict || gone || saving || !note.title.trim()} aria-busy={saving} onClick={() => void save()}>
            {t('desk.save')} {modLabel('S')}
          </button>
        </>
      )}
      <EvidencePanel id={id} />
    </div>
  )
}

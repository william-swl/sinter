import { isMod, modLabel } from '../../shared/shortcuts'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Note } from '../../shared/desktop'
import { CONCEPT_STATUSES } from '../../shared/schema'
import { EvidencePanel } from '../claims/EvidencePanel'
import { RichText } from '../chat/RichText'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { Modal } from '../ui/Modal'
import { useFindHighlight } from '../ui/highlight'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import type { Citation } from '../../shared/workspace'
import { commit, discard, draftTitle, useDrafts } from './drafts'
import { ConflictBar, RelatedRaw, useCitations } from './shared'
import { Backlinks, ReadRelated } from './Backlinks'

export function DraftPrompt() {
  const { t } = useTranslation()
  const prompt = useDrafts((s) => s.confirm)
  const root = useWorkspace((s) => s.view?.root)
  const [saving, setSaving] = useState(false)
  if (!prompt || !root) return null
  // Whatever happens, the prompt is answered: a save that throws must not leave the guard waiting forever.
  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      for (const id of prompt.ids) {
        const { notes, claims } = useDrafts.getState()
        const note = notes[id]
        const claim = claims[id]
        if (note && !(await commit(root, { kind: 'edit', note }))) {
          prompt.done(false)
          return
        }
        if (claim) {
          const outcome = await window.sinter.claims.update({ id, hash: claim.hash, title: claim.title, body: claim.body, related_concepts: claim.related_concepts, related_raw: claim.related_raw })
          if (outcome !== 'ok') {
            toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
            prompt.done(false)
            return
          }
        }
        discard([id])
      }
      prompt.done(true)
    } catch {
      toast({ tone: 'warn', title: t('desk.saveFailedToast', { name: prompt.ids.map((id) => draftTitle(id)).join(', ') }) })
      prompt.done(false)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal title={t('desk.dirty')} width="w-[440px]" onClose={() => !saving && prompt.done(false)} onConfirm={() => void save()}>
      <p className="m-0 text-fg-body">{prompt.ids.map((id) => draftTitle(id)).join(', ')}</p>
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
  const draft = useDrafts((s) => s.notes[id])
  // R-DESK-06: concepts open for reading; a draft in progress reopens in the editor.
  const [mode, setMode] = useState<'read' | 'edit'>(draft ? 'edit' : 'read')
  // One save at a time: a second press would send the old hash again and report a conflict that is not there.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    void window.sinter.note(view.root, id).then(
      (n) => {
        if (active) setDisk(n)
      },
      () => {
        if (active) setDisk(null)
      }
    )
    return () => {
      active = false
    }
  }, [view, id])
  const note = draft ?? disk
  const citations = useCitations(note?.body ?? '', mode === 'read')
  const readRef = useRef<HTMLElement>(null)
  useFindHighlight(readRef, mode === 'read' && !!note, [note?.body], id)
  if (!note) return <p className="p-4">{t(disk === null ? 'desk.fail' : 'desk.loading')}</p>
  // The file was removed (or cannot be read) while this text was being written.
  const gone = !!draft && disk === null
  const conflict = draft && disk !== undefined && disk !== null && draft.hash !== disk.hash
  function patch(value: Partial<Note>) {
    if (!note) return
    const next = { ...note, ...value }
    // Typing the text back to what the file says leaves nothing unsaved.
    const same = disk && next.title === disk.title && next.parent_id === disk.parent_id && next.status === disk.status && next.body === disk.body && next.related_raw.join('\n') === disk.related_raw.join('\n')
    if (same && !conflict) discard([id])
    else useDrafts.setState((s) => ({ notes: { ...s.notes, [id]: next } }))
  }
  async function write(note: Note) {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      if (await commit(view.root, { kind: 'edit', note })) {
        if (draft === useDrafts.getState().notes[id]) discard([id])
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }
  const save = () => (draft && !conflict && !gone ? write(draft) : undefined)
  // R-DESK-06: keep my version on purpose: it is saved on top of whatever is on disk now, and the disk version stays in the history snapshot.
  const overwrite = () => (draft && disk ? write({ ...draft, hash: disk.hash }) : undefined)
  // Descendants cannot be a parent: they come right after it in the tree with a greater depth.
  const here = view.concepts.findIndex((c) => c.id === id)
  const below = new Set<string>()
  if (here >= 0) for (let i = here + 1; i < view.concepts.length && view.concepts[i]!.depth > view.concepts[here]!.depth; i++) below.add(view.concepts[i]!.id)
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
      <div className="flex items-center justify-end gap-2">
        {draft && mode === 'read' && (
          <>
            <span className="text-meta text-exploring" data-testid="unsaved">
              {t('desk.unsaved')}
            </span>
            <button className="l-btn l-btn-sm l-btn-primary" disabled={!!conflict || gone || saving} aria-busy={saving} onClick={() => void save()}>
              {t('desk.save')} {modLabel('S')}
            </button>
          </>
        )}
        <span className="inline-flex rounded-md border border-line overflow-hidden" role="group" aria-label={t('desk.mode')}>
          {(['read', 'edit'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className="px-3 py-0.5 aria-pressed:bg-[var(--bg-selected)]" onClick={() => setMode(m)}>
              {t('desk.' + m)}
            </button>
          ))}
        </span>
      </div>
      {gone && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-danger bg-danger/5 text-dense flex flex-wrap items-center gap-2" data-testid="concept-gone">
          <span className="flex-1">{t('desk.diskGone')}</span>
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
      <EvidencePanel id={id} />
      {mode === 'read' ? (
        <article ref={readRef} className="select-text" data-testid="concept-read">
          <h1 className="text-display font-semibold text-fg mb-2">{note.title}</h1>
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
          <input className="l-input !mt-0 font-semibold text-body" aria-label={t('desk.title')} value={note.title} onChange={(e) => patch({ title: e.target.value })} />
          <div className="flex gap-2 flex-wrap">
            <select className="l-select !mt-0 !w-auto" aria-label={t('desk.parentId')} value={note.parent_id} onChange={(e) => patch({ parent_id: e.target.value })}>
              <option value="root">{t('desk.root')}</option>
              {view.concepts
                .filter((c) => c.id !== id && !below.has(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
            </select>
            <select className="l-select !mt-0 !w-auto" aria-label={t('desk.status')} value={note.status} onChange={(e) => patch({ status: e.target.value as Note['status'] })}>
              {CONCEPT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t('desk.' + s)}
                </option>
              ))}
            </select>
          </div>
          <RelatedRaw value={note.related_raw} files={view.raw.map((f) => f.file)} onChange={(related_raw) => patch({ related_raw })} />
          <textarea
            aria-label="Markdown"
            className="l-input !mt-0 flex-1 min-h-32 p-3 font-mono-num text-fg-body select-text"
            value={note.body}
            onChange={(e) => patch({ body: e.target.value })}
          />
          <button className="l-btn l-btn-primary self-end px-3" disabled={!draft || !!conflict || gone || saving} aria-busy={saving} onClick={() => void save()}>
            {t('desk.save')} {modLabel('S')}
          </button>
        </>
      )}
    </div>
  )
}

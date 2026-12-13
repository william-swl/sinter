import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { Note } from '../../shared/desktop'
import { CONCEPT_STATUSES } from '../../shared/schema'
import { EvidencePanel } from '../claims/EvidencePanel'
import { useWorkspace } from '../store/workspace'
import { commit, discard, useDrafts } from './drafts'

export function DraftPrompt() {
  const { t } = useTranslation()
  const prompt = useDrafts((s) => s.confirm)
  const root = useWorkspace((s) => s.view?.root)
  if (!prompt || !root) return null
  const save = async () => {
    for (const id of prompt.ids) {
      const note = useDrafts.getState().notes[id]
      if (note && !(await commit(root, { kind: 'edit', note }))) {
        prompt.done(false)
        return
      }
      discard([id])
    }
    prompt.done(true)
  }
  return (
    <div className="fixed inset-0 bg-[var(--backdrop)] z-50 grid place-items-center" role="dialog">
      <div className="p-5 rounded-xl bg-surface space-y-4">
        <b>{t('desk.dirty')}</b>
        <p>{prompt.ids.map((id) => useDrafts.getState().notes[id]?.title).join(', ')}</p>
        <div className="flex gap-4 justify-end">
          <button onClick={() => prompt.done(false)}>{t('desk.cancel')}</button>
          <button className="text-danger" onClick={() => prompt.done(true)}>
            {t('desk.discard')}
          </button>
          <button className="text-accent-soft" onClick={() => void save()}>
            {t('desk.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
export function ConceptEditor({ id }: { id: string }) {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [disk, setDisk] = useState<Note | null>()
  const draft = useDrafts((s) => s.notes[id])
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
  if (!note) return <p className="p-4">{t(disk === null ? 'desk.fail' : 'desk.loading')}</p>
  const conflict = draft && disk !== undefined && draft.hash !== disk?.hash
  function patch(value: Partial<Note>) {
    if (note) useDrafts.setState((s) => ({ notes: { ...s.notes, [id]: { ...note, ...value } } }))
  }
  async function save() {
    if (draft && !conflict && (await commit(view.root, { kind: 'edit', note: draft }))) {
      if (draft === useDrafts.getState().notes[id]) discard([id])
    }
  }
  return (
    <div
      className="h-full flex flex-col overflow-auto p-4 gap-3 text-ui [&_input]:border [&_select]:border [&_input]:border-line [&_select]:border-line [&_input]:p-1 [&_select]:p-1 [&_select]:bg-surface"
      onKeyDown={(e) => {
        if (e.metaKey && e.key === 's') {
          e.preventDefault()
          void save()
        }
      }}
    >
      {conflict && (
        <div role="alert" className="border-l-2 border-exploring p-2">
          {t('desk.conflict')}
          <pre className="max-h-28 overflow-auto whitespace-pre-wrap select-text">{disk?.body}</pre>
          <button className="l-btn text-accent-soft" onClick={() => discard([id])}>
            {t('desk.reload')}
          </button>
        </div>
      )}
      <EvidencePanel id={id} />
      <input className="font-semibold text-body" aria-label={t('desk.title')} value={note.title} onChange={(e) => patch({ title: e.target.value })} />
      <div className="flex gap-2 flex-wrap">
        <select aria-label={t('desk.parentId')} value={note.parent_id} onChange={(e) => patch({ parent_id: e.target.value })}>
          <option value="root">{t('desk.root')}</option>
          {view.concepts
            .filter((c) => c.id !== id)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
        </select>
        <select aria-label={t('desk.status')} value={note.status} onChange={(e) => patch({ status: e.target.value as Note['status'] })}>
          {CONCEPT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t('desk.' + s)}
            </option>
          ))}
        </select>
      </div>
      <label>
        {t('desk.related')}
        <input className="w-full" value={note.related_raw.join(',')} onChange={(e) => patch({ related_raw: e.target.value.split(',') })} />
      </label>
      <textarea
        aria-label="Markdown"
        className="flex-1 min-h-32 border border-line rounded-lg p-3 font-mono-num text-fg-body select-text"
        value={note.body}
        onChange={(e) => patch({ body: e.target.value })}
      />
      <button className="l-btn bg-accent text-on-accent self-end px-3" disabled={!draft || !!conflict} onClick={() => void save()}>
        {t('desk.save')} ⌘S
      </button>
    </div>
  )
}

import { diffLines } from 'diff'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { Note } from '../../shared/desktop'
import { CONCEPT_STATUSES } from '../../shared/schema'
import { EvidencePanel } from '../claims/EvidencePanel'
import { RichText } from '../chat/RichText'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import type { Citation } from '../../shared/workspace'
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
/** R-DESK-06: choose the raw/ files a concept relates to; files that no longer exist stay listed so they can be removed. */
export function RelatedRaw({ value, files, onChange }: { value: string[]; files: string[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation()
  const toggle = (file: string) => onChange(value.includes(file) ? value.filter((f) => f !== file) : [...value, file])
  return (
    <div data-testid="related-raw">
      <span>{t('desk.related')}</span>
      <div className="flex flex-wrap gap-1 mt-1">
        {value.map((file) => (
          <span key={file} className="inline-flex items-center gap-1 px-2 rounded-full bg-[var(--bg-selected)] text-meta">
            {file}
            {!files.includes(file) && <span className="text-danger" title={t('desk.relatedMissing')}>⚠</span>}
            <button type="button" aria-label={`${t('desk.removeRelated')} ${file}`} onClick={() => toggle(file)}>
              ✕
            </button>
          </span>
        ))}
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer text-accent-soft">{t('desk.pickRelated')}</summary>
        <div className="mt-1 max-h-40 overflow-auto rounded-lg border border-line bg-surface p-1">
          {files.length === 0 && <p className="p-1 text-fg-3">{t('desk.noRaw')}</p>}
          {files.map((file) => (
            <label key={file} className="flex items-center gap-2 px-1.5 py-0.5 rounded hover:bg-hover">
              <input type="checkbox" checked={value.includes(file)} onChange={() => toggle(file)} />
              <span className="truncate">{file}</span>
            </label>
          ))}
        </div>
      </details>
    </div>
  )
}

/** R-DESK-06: what the file on disk says compared with the draft, line by line. */
function Compare({ disk, mine }: { disk: string; mine: string }) {
  const { t } = useTranslation()
  return (
    <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap select-text text-meta" data-testid="conflict-diff" aria-label={`${t('desk.disk')} → ${t('desk.mine')}`}>
      {diffLines(disk, mine).map((d, i) => (
        <span key={i} className={d.added ? 'text-mastered' : d.removed ? 'text-danger' : 'text-fg-3'}>
          {d.added ? '+ ' : d.removed ? '− ' : '  '}
          {d.value}
        </span>
      ))}
    </pre>
  )
}

export function ConceptEditor({ id }: { id: string }) {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [disk, setDisk] = useState<Note | null>()
  const draft = useDrafts((s) => s.notes[id])
  // R-DESK-06: concepts open for reading; a draft in progress reopens in the editor.
  const [mode, setMode] = useState<'read' | 'edit'>(draft ? 'edit' : 'read')
  const [comparing, setComparing] = useState(false)
  const [citations, setCitations] = useState<Citation[]>([])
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
  const text = note?.body ?? ''
  useEffect(() => {
    if (mode !== 'read') return
    let active = true
    void window.sinter.source.citations(text).then(
      (c) => active && setCitations(c),
      () => active && setCitations([])
    )
    return () => {
      active = false
    }
  }, [mode, text])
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
  // R-DESK-06: keep my version on purpose: it is saved on top of whatever is on disk now, and the disk version stays in the history snapshot.
  async function overwrite() {
    if (draft && disk && (await commit(view.root, { kind: 'edit', note: { ...draft, hash: disk.hash } }))) {
      if (draft === useDrafts.getState().notes[id]) discard([id])
      setComparing(false)
    }
  }
  const openCitation = (c: Citation) => useLearning.getState().show({ id: sourceTabId(c.source, c.chunkId), title: sourceTabTitle(c.source, c.page), data: 'source' })
  return (
    <div
      className="h-full flex flex-col overflow-auto p-4 gap-3 text-ui [&_input]:border [&_select]:border [&_input]:border-line [&_select]:border-line [&_input]:p-1 [&_select]:p-1 [&_select]:bg-surface"
      onKeyDown={(e) => {
        if (e.metaKey && e.key === 's' && mode === 'edit') {
          e.preventDefault()
          void save()
        }
      }}
    >
      <div className="flex items-center justify-end">
        <span className="inline-flex rounded-md border border-line overflow-hidden" role="group" aria-label={t('desk.mode')}>
          {(['read', 'edit'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className="px-3 py-0.5 aria-pressed:bg-[var(--bg-selected)]" onClick={() => setMode(m)}>
              {t('desk.' + m)}
            </button>
          ))}
        </span>
      </div>
      {conflict && (
        <div role="alert" className="border-l-[3px] border-exploring bg-inset rounded p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('desk.conflict')}</span>
            <span className="flex gap-1.5">
              <button className="l-btn px-2" aria-pressed={comparing} onClick={() => setComparing((c) => !c)}>
                {t('desk.compare')}
              </button>
              <button className="l-btn bg-accent text-on-accent px-2" onClick={() => void overwrite()}>
                {t('desk.overwrite')}
              </button>
              <button className="l-btn l-btn-subtle px-2" onClick={() => discard([id])}>
                {t('desk.reload')}
              </button>
            </span>
          </div>
          {comparing && <Compare disk={disk?.body ?? ''} mine={note.body} />}
        </div>
      )}
      <EvidencePanel id={id} />
      {mode === 'read' ? (
        <article className="select-text" data-testid="concept-read">
          <h1 className="text-[20px] font-semibold text-fg mb-2">{note.title}</h1>
          <div className="text-body leading-[1.7] text-fg-body">
            <RichText text={note.body} citations={citations} onCitation={openCitation} />
          </div>
        </article>
      ) : (
        <>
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
          <RelatedRaw value={note.related_raw} files={view.raw.map((f) => f.file)} onChange={(related_raw) => patch({ related_raw })} />
          <textarea
            aria-label="Markdown"
            className="flex-1 min-h-32 border border-line rounded-lg p-3 font-mono-num text-fg-body select-text"
            value={note.body}
            onChange={(e) => patch({ body: e.target.value })}
          />
          <button className="l-btn bg-accent text-on-accent self-end px-3" disabled={!draft || !!conflict} onClick={() => void save()}>
            {t('desk.save')} ⌘S
          </button>
        </>
      )}
    </div>
  )
}

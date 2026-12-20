import { isMod, modLabel } from '../../shared/shortcuts'
import { MoreHorizontal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDoc } from '../../shared/claims'
import type { Citation } from '../../shared/workspace'
import { CLAIM_STATUSES, type ClaimStatus } from '../../shared/schema'
import { RichText } from '../chat/RichText'
import { discard, useDrafts, type ClaimEdit } from '../editor/drafts'
import { ConflictBar, RelatedConcepts, RelatedRaw, useCitations, useTitleFocus } from '../editor/shared'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { EvidencePanel } from './EvidencePanel'
import { ImpactPanel } from './ImpactPanel'
import { Lamp } from './Lamp'
import { RigorPanel } from './RigorPanel'
import { ConfirmDelete } from '../ui/ConfirmDelete'
import { menuProps } from '../ui/menu'
import { useFindHighlight } from '../ui/highlight'
import { ReadRelated } from '../editor/Backlinks'
import { Autosave } from '../editor/Autosave'
import { MarkdownEditor } from '../editor/MarkdownEditor'
import { openInEdit } from './new'

/**
 * R-CLM-04 / R-DESK-07: edit a claim's words. Its status is changed here by you, and nowhere else.
 * Unsaved text lives in the shared draft store, so closing the tab, switching project or quitting asks first.
 */
export function ClaimEditor({ id }: { id: string }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  // The claim as the file says now; the draft remembers the version it started from.
  const [disk, setDisk] = useState<ClaimDoc | null | undefined>()
  const draft = useDrafts((s) => s.claims[id])
  const titleField = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'read' | 'edit'>(draft || openInEdit.delete(id) ? 'edit' : 'read')
  useTitleFocus(id, setMode, titleField)
  const [deleting, setDeleting] = useState(false)
  // R-DESK-07: one save at a time; a second press while the first is on its way would send the old hash again and report a conflict that is not there.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [statusBusy, setStatusBusy] = useState(false)
  // A save started while the status change is on its way would carry the version that change is about to replace.
  const statusRef = useRef(false)
  const [justSaved, setJustSaved] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuBox = useRef<HTMLSpanElement>(null)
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
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (savedTimer.current && clearTimeout(savedTimer.current)), [])

  const load = useCallback(
    () =>
      window.sinter.claims.read(id).then(
        (doc) => doc,
        () => null
      ),
    [id]
  )
  // A reload that failed while a claim is on screen leaves what is shown as it was, and says it may be out of date.
  const [refreshFailed, setRefreshFailed] = useState(false)
  const refresh = useCallback(async () => {
    const doc = await load()
    if (doc) {
      setDisk(doc)
      setRefreshFailed(false)
    } else {
      setDisk((d) => (d === undefined ? null : d))
      setRefreshFailed(true)
    }
  }, [load])
  useEffect(() => {
    let live = true
    void load().then((doc) => {
      if (!live) return
      if (doc) {
        setDisk(doc)
        setRefreshFailed(false)
      } else {
        setDisk((d) => (d === undefined ? null : d))
        setRefreshFailed(true)
      }
    })
    return () => {
      live = false
    }
  }, [load, view])

  const text = draft?.body ?? disk?.body ?? ''
  const citations = useCitations(text, mode === 'read')
  const readRef = useRef<HTMLElement>(null)
  useFindHighlight(readRef, mode === 'read' && !!disk, [text], id)
  if (disk === undefined) return <p className="p-4">{t('desk.loading')}</p>
  if (disk === null)
    return (
      <p className="p-4" role="alert">
        {t('desk.fail')}{' '}
        <button type="button" className="l-btn l-btn-sm" onClick={() => void refresh()}>
          {t('desk.retry')}
        </button>
      </p>
    )
  const shown: Pick<ClaimEdit, 'title' | 'body' | 'related_concepts' | 'related_raw'> = draft ?? disk
  const conflict = !saving && !!draft && draft.hash !== disk.hash
  // The first edit starts a draft from what is on disk; every later edit changes it.
  const patch = (value: Partial<ClaimEdit>) => {
    const next = { ...(useDrafts.getState().claims[id] ?? { id, hash: disk.hash, title: disk.title, body: disk.body, related_concepts: disk.related_concepts, related_raw: disk.related_raw }), ...value }
    // Typing the text back to what the file says leaves nothing unsaved.
    const same = next.hash === disk.hash && next.title === disk.title && next.body === disk.body && next.related_concepts.join('\n') === disk.related_concepts.join('\n') && next.related_raw.join('\n') === disk.related_raw.join('\n')
    if (same && !savingRef.current) discard([id])
    else useDrafts.setState((s) => ({ claims: { ...s.claims, [id]: next } }))
  }
  const send = async (edit: ClaimEdit, hash: string) => {
    if (savingRef.current || statusRef.current || !edit.title.trim()) return
    savingRef.current = true
    setSaving(true)
    try {
      const outcome = await window.sinter.claims.update({ id, hash, title: edit.title, body: edit.body, related_concepts: edit.related_concepts, related_raw: edit.related_raw })
      if (outcome !== 'ok') return void toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
      const doc = await load()
      if (useWorkspace.getState().view?.root !== view?.root) return
      // Saved, but not readable back: the typed text stays rather than being dropped for a version that may be the old one.
      if (!doc) return void toast({ tone: 'warn', title: t('desk.savedReadFailed') })
      setDisk(doc)
      const current = useDrafts.getState().claims[id]
      if (edit === current) discard([id])
      else if (current?.hash === edit.hash && doc.title === edit.title && doc.body === edit.body &&
        doc.related_concepts.join('\n') === edit.related_concepts.join('\n') && doc.related_raw.join('\n') === edit.related_raw.join('\n')) {
        useDrafts.setState(s => ({ claims: { ...s.claims, [id]: { ...current, hash: doc.hash } } }))
      }
      setJustSaved(true)
      if (savedTimer.current) clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setJustSaved(false), 1500)
    } catch {
      toast({ tone: 'warn', title: t('claims.saveFailed') })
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
    return (draft && !conflict ? send(draft, draft.hash) : undefined)
  }
  // R-DESK-07: keep my version on purpose; it is saved against the file's current version.
  const overwrite = () => (draft ? send(draft, disk.hash) : undefined)
  const setStatus = async (status: ClaimStatus) => {
    // Not while a save is on its way either: both would write from the same version of the file.
    if (statusRef.current || savingRef.current) return
    statusRef.current = true
    setStatusBusy(true)
    const startedIn = useWorkspace.getState().view?.root
    try {
      const outcome = await window.sinter.claims.setStatus({ id, hash: disk.hash, status })
      if (outcome !== 'ok') {
        // A refused change says so and stops: moving the draft's version on here would hide that the file was changed elsewhere.
        toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
        return
      }
      const before = disk
      const doc = await load()
      // Another workspace was opened while this was on its way: its drafts are not this answer's to touch.
      if (!doc || useWorkspace.getState().view?.root !== startedIn) return
      setDisk(doc)
      // Changing the status rewrites the file but not its words: a draft started from the old version is still on top of the same text, so it is not a conflict.
      useDrafts.setState((s) => {
        const mine = s.claims[id]
        return mine && mine.hash === before.hash && doc.body === before.body && doc.title === before.title && doc.related_concepts.join('\n') === before.related_concepts.join('\n') && doc.related_raw.join('\n') === before.related_raw.join('\n') ? { claims: { ...s.claims, [id]: { ...mine, hash: doc.hash } } } : s
      })
    } catch {
      toast({ tone: 'warn', title: t('claims.statusFailed') })
    } finally {
      statusRef.current = false
      setStatusBusy(false)
    }
  }
  const remove = async () => {
    try {
      const outcome = await window.sinter.claims.delete({ id, hash: disk.hash })
      if (outcome !== 'ok') return void toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
      // R-DESK-15: a claim that is gone leaves no draft behind to be asked about when closing or switching.
      discard([id])
      useLearning.getState().dropTabs({ id })
      setDeleting(false)
    } catch {
      toast({ tone: 'warn', title: t('desk.deleteFailed') })
    }
  }
  const openCitation = (c: Citation) => useLearning.getState().show({ id: sourceTabId(c.source, c.chunkId), title: sourceTabTitle(c.source, c.page), data: 'source' })

  return (
    <div
      className="h-full flex flex-col overflow-auto p-4 gap-3 text-ui"
      data-testid="claim-editor"
      onKeyDown={(e) => {
        if (isMod(e) && e.key.toLowerCase() === 's' && (mode === 'edit' || draft)) {
          e.preventDefault()
          void save()
        }
      }}
    >
      <Autosave token={draft} enabled={!!draft && !conflict && !saving && !statusBusy && !!draft.title.trim()} run={() => draft && void send(draft, draft.hash)} />
      <div className="flex flex-wrap items-center gap-3">
        <select
          className="l-select !mt-0 !w-auto !py-0.5 !rounded-full text-meta"
          aria-label={t('claims.status.label')}
          title={t('claims.status.onlyYou')}
          disabled={statusBusy || saving || conflict}
          value={disk.status}
          onChange={(e) => void setStatus(e.target.value as ClaimStatus)}
        >
          {CLAIM_STATUSES.map((st) => (
            <option key={st} value={st}>
              {t(`claims.status.${st}`)}
            </option>
          ))}
        </select>
        <Lamp kind="evidence" value={disk.evidence_light} />
        <Lamp kind="rigor" value={disk.rigor_light} />
        {disk.impact_alert && <span className="px-2 rounded-full border border-danger/40 text-meta text-danger">⚠ {t('claims.impact')}</span>}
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
          <button className="l-btn l-btn-sm l-btn-primary" disabled={conflict || saving} aria-busy={saving} onClick={() => void save()}>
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
                {t('desk.delete')}
              </button>
            </div>
          )}
        </span>
      </div>
      {deleting && (
        <ConfirmDelete title={t('desk.deleteClaimTitle', { name: shown.title })} onConfirm={remove} onClose={() => setDeleting(false)}>
          <p>{t('desk.deleteClaimBody')}</p>
        </ConfirmDelete>
      )}
      {refreshFailed && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-review bg-review/5 text-dense flex flex-wrap items-center gap-2" data-testid="claim-refresh-failed">
          <span className="flex-1">{t('desk.refreshFailed')}</span>
          <button type="button" className="l-btn l-btn-sm" onClick={() => void refresh()}>
            {t('desk.retry')}
          </button>
        </div>
      )}
      <ImpactPanel doc={disk} reload={refresh} />
      {conflict && <ConflictBar testId="claim-conflict" disk={disk.body} mine={shown.body} facts={[{ label: t('desk.fieldTitle'), disk: disk.title, mine: shown.title }, { label: t('desk.fieldConcepts'), disk: disk.related_concepts.join(', '), mine: shown.related_concepts.join(', ') }, { label: t('desk.fieldRelated'), disk: disk.related_raw.join(', '), mine: shown.related_raw.join(', ') }]} onOverwrite={() => void overwrite()} onDiscard={() => discard([id])} />}
      {mode === 'read' ? (
        <article ref={readRef} className="select-text" data-testid="claim-read">
          <h1 className="text-display font-semibold text-fg mb-2">{shown.title.trim() || t('requiredTitle')}</h1>
          <div className="text-body leading-[1.7] text-fg-body">
            <RichText text={shown.body} citations={citations} onCitation={openCitation} />
          </div>
          <div className="mt-4">
            <ReadRelated concepts={shown.related_concepts} raw={shown.related_raw} />
          </div>
        </article>
      ) : (
        <>
          <label className="block text-meta text-fg-2">
            {t('desk.title')}
            <input ref={titleField} className="l-input font-semibold text-body" value={shown.title} aria-invalid={!shown.title.trim() || undefined} onChange={(e) => patch({ title: e.target.value })} />
            {!shown.title.trim() && (
              <span className="block mt-0.5 text-meta text-danger" role="alert">
                {t('desk.titleRequired')}
              </span>
            )}
          </label>
          <RelatedConcepts value={shown.related_concepts} concepts={(view?.concepts ?? []).map((c) => ({ id: c.id, title: c.title }))} onChange={(related_concepts) => patch({ related_concepts })} />
          <RelatedRaw value={shown.related_raw} files={(view?.raw ?? []).map((f) => f.file)} onChange={(related_raw) => patch({ related_raw })} />
          <MarkdownEditor value={shown.body} onChange={(body) => patch({ body })} onCitation={openCitation} />
          <button className="l-btn l-btn-primary self-end px-3" disabled={!draft || conflict || saving || !shown.title.trim()} aria-busy={saving} onClick={() => void save()}>
            {t('desk.save')} {modLabel('S')}
          </button>
        </>
      )}
      <EvidencePanel id={id} />
      <RigorPanel doc={disk} reload={refresh} />
    </div>
  )
}

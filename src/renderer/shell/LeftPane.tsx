import { modLabel } from '../../shared/shortcuts'
import { useEffect, useRef, useState } from 'react'
import { IMPORTED_EVENT, type ImportedDetail } from './GlobalDrop'
import { useLearning } from '../store/learning'
import { useNewConcept } from '../store/newConcept'
import { toast } from '../store/toasts'
import i18n from '../i18n'
import { openInEdit } from '../claims/new'
import { ConfirmDelete } from '../ui/ConfirmDelete'
import { baseName } from '../ui/path'
import { reportImport } from './imports'
import { BookMarked, BookOpen, ChevronDown, ChevronRight, File, Pencil, Plus, Trash2, FileCode, FileSpreadsheet, FileText, Globe, MessageSquare, Presentation, Scale, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RawKind, WorkspaceView } from '../../shared/workspace'
import { LEDGER_TAB_ID, parseLinksTabId, parseSourceTabId } from '../source/tab'
import { RawRow } from './RawRow'
import { foldedKey, useWorkspace } from '../store/workspace'
import { fileProblemText } from '../workspace/problems'
import { ProviderPanel } from '../workspace/ProviderPanel'
import { StatusIcon } from '../workspace/StatusIcon'

const RAW_ICON: Record<RawKind, LucideIcon> = { pdf: FileText, docx: FileText, xlsx: FileSpreadsheet, pptx: Presentation, web: Globe, code: FileCode, text: File, other: File }

/** R-DESK-10: a section title that folds its list away and back; what is folded is remembered. */
function SectionHeader({ id, label, count, extra, folded, onToggle }: { id: string; label: string; count: number | string; extra?: ReactNode; folded: boolean; onToggle: () => void }) {
  return (
    <div className="px-2 mb-1 flex items-center justify-between text-xs font-medium tracking-wider text-fg-3">
      <button type="button" className="flex items-center gap-1 hover:text-fg" aria-expanded={!folded} aria-controls={`left-${id}`} onClick={onToggle}>
        {folded ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        {label}
      </button>
      <span className="font-mono-num whitespace-nowrap flex items-center gap-1">
        {count}
        {extra}
      </span>
    </div>
  )
}

function readFolded(key: string): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

/** The tab the reader is looking at, as the ids the left list uses: a concept, claim, session or raw file. */
export function activeTarget(active: { id: string; data?: string } | null): { id: string; file: string | null } {
  if (!active) return { id: '', file: null }
  const source = parseSourceTabId(active.id)?.source ?? parseLinksTabId(active.id)
  return { id: active.id, file: source }
}

/** R-DESK-13: the rows ↑ / ↓ can land on — those not inside a folded (hidden) section. */
export function navRows(root: ParentNode | null | undefined): HTMLElement[] {
  return [...(root?.querySelectorAll<HTMLElement>('[data-nav]') ?? [])].filter((el) => !el.closest('[hidden]'))
}

type ClaimAttention = 'pending' | 'yellow' | 'red' | 'impact'
const ATTENTION: Record<ClaimAttention, (c: WorkspaceView['claims'][number]) => boolean> = {
  pending: (c) => c.evidence_light === 'pending',
  yellow: (c) => c.evidence_light === 'yellow' || c.rigor_light === 'challenged',
  red: (c) => c.evidence_light === 'red',
  impact: (c) => c.impact_alert
}

/** R-DESK-16: how many claims need a look — not yet checked, yellow, red, or hit by a change — each a filter on the list. */
function ClaimSummary({ claims, value, onChange }: { claims: WorkspaceView['claims']; value: ClaimAttention | null; onChange: (next: ClaimAttention | null) => void }) {
  const { t } = useTranslation()
  const shown = (Object.keys(ATTENTION) as ClaimAttention[]).map((k) => [k, claims.filter(ATTENTION[k]).length] as const).filter(([, n]) => n > 0)
  if (!shown.length) return null
  return (
    <div className="flex flex-wrap gap-1 px-2 mb-1" data-testid="claim-summary">
      {shown.map(([k, n]) => (
        <button key={k} type="button" aria-pressed={value === k} className="px-1.5 rounded-full border border-line-subtle text-meta text-fg-2 hover:text-fg aria-pressed:bg-[var(--bg-selected)] aria-pressed:text-fg" onClick={() => onChange(value === k ? null : k)}>
          {t(`left.claimSummary.${k}`, { count: n })}
        </button>
      ))}
    </div>
  )
}

/** R-DESK-15: a blank claim, straight into the editor — no model, no draft dialog. */
async function newClaim() {
  const made = await window.sinter.claims.create({ title: i18n.t('desk.untitledClaim'), claim: i18n.t('desk.newClaimBody') }).catch(() => 'invalid' as const)
  if (made === 'invalid') return void toast({ tone: 'warn', title: i18n.t('desk.newClaimFailed') })
  openInEdit.add(made.id)
  useLearning.getState().show({ id: made.id, title: i18n.t('desk.untitledClaim'), data: 'claim' })
}

/** R-DESK-15: a session in the list, with a rename and a delete that show on hover. */
function SessionRow({ session: s, active }: { session: { id: string; file: string; title: string }; active: boolean }) {
  const { t } = useTranslation()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const why = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const fail = (e: unknown) => toast({ tone: 'warn', title: t('desk.deleteFailed'), detail: why(e) })
  // R-DESK-15: Enter and the blur that follows it are one commit, not two.
  const committed = useRef(false)
  const row = useRef<HTMLDivElement>(null)
  const commit = async (title: string) => {
    if (committed.current) return
    committed.current = true
    setRenaming(null)
    if (title.trim() && title.trim() !== s.title) await window.sinter.session.rename(s.id, title.trim()).catch((e) => toast({ tone: 'warn', title: t('desk.renameFailed'), detail: why(e) }))
  }
  if (renaming !== null)
    return (
      <input
        autoFocus
        className="l-input !mt-0"
        aria-label={t('desk.rename')}
        value={renaming}
        maxLength={120}
        onChange={(e) => setRenaming(e.target.value)}
        onBlur={() => void commit(renaming)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            committed.current = true
            setRenaming(null)
            // The row comes back in the next frame; hand it the focus so the keyboard is not lost.
            requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[data-nav]')?.focus())
          }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            void commit(renaming)
            // Enter hands the focus back to the row (a blur commit does not: the learner went elsewhere on purpose).
            requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[data-nav]')?.focus())
          }
        }}
      />
    )
  return (
    <div ref={row} className={`l-row reveal-host ${active ? 'active' : ''}`} title={s.file}>
      <button type="button" data-nav className="flex flex-1 min-w-0 items-center gap-2 text-left" onClick={() => void useLearning.getState().openSession(s.id)}>
        <MessageSquare className="w-3.5 h-3.5 text-accent-fg shrink-0" />
        <span className="truncate flex-1 text-ui">{s.title}</span>
      </button>
      <span className="reveal-float">
        <button className="text-fg-3 hover:text-fg shrink-0 p-0.5" title={t('desk.rename')} aria-label={`${t('desk.rename')} · ${s.title}`} onClick={() => ((committed.current = false), setRenaming(s.title))}>
          <Pencil className="w-3 h-3" />
        </button>
        <button className="text-fg-3 hover:text-fg shrink-0 p-0.5" title={t('desk.delete')} aria-label={`${t('desk.delete')} · ${s.title}`} onClick={() => setDeleting(true)}>
          <Trash2 className="w-3 h-3" />
        </button>
      </span>
      {deleting && (
        <ConfirmDelete
          title={t('desk.deleteSessionTitle', { name: s.title })}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            try {
              await window.sinter.session.delete(s.id)
              useLearning.getState().dropTabs({ id: s.id })
              setDeleting(false)
            } catch (e) {
              // The confirmation stays open, so another press tries again.
              fail(e)
            }
          }}
        >
          <p>{t('desk.deleteSessionBody')}</p>
        </ConfirmDelete>
      )}
    </div>
  )
}

export function LeftPane() {
  const { t } = useTranslation()
  const ingest = useLearning((s) => s.ingest)
  const view = useWorkspace((s) => s.view)
  const active = activeTarget(useLearning((s) => s.active))
  const [filter, setFilter] = useState('')
  const [attention, setAttention] = useState<ClaimAttention | null>(null)
  const foldKey = foldedKey(view?.root ?? '')
  const [folded, setFolded] = useState(() => readFolded(foldKey))
  const tree = useRef<HTMLDivElement>(null)
  const fold = (id: string) =>
    setFolded((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      try {
        localStorage.setItem(foldKey, JSON.stringify(next))
      } catch {
        // Folding still works for this session when storage is unavailable.
      }
      return next
    })
  // R-DESK-10: the filter narrows every list by name; with one typed, sections show their matches whether folded or not.
  const q = filter.trim().toLowerCase()
  const hit = (...texts: string[]) => !q || texts.some((x) => x.toLowerCase().includes(q))
  const isFolded = (id: string) => !q && !!folded[id]
  // Files that are neither ingested nor being worked on.
  const pending = (view?.raw ?? []).filter((f) => !f.indexed && !ingest.some((i) => i.file === f.file))
  // What the filter lets through, so each section can say "3/12" and the whole list can say "nothing".
  const concepts = (view?.concepts ?? []).filter((c) => hit(c.title, c.slug, c.id))
  const invalid = (view?.invalid ?? []).filter((f) => hit(f.file))
  // A broken file is listed with its own kind: concepts with concepts, claims with claims.
  const isClaimFile = (f: { file: string }) => f.file.startsWith('claims/')
  const invalidConcepts = invalid.filter((f) => !isClaimFile(f))
  const invalidClaims = invalid.filter(isClaimFile)
  const allInvalid = view?.invalid ?? []
  const raws = (view?.raw ?? []).filter((f) => hit(f.name, f.file))
  // A filter whose claims are all gone (checked, resolved) stops applying by itself instead of leaving an empty list that cannot be undone.
  const activeAttention = attention && (view?.claims ?? []).some(ATTENTION[attention]) ? attention : null
  const claims = (view?.claims ?? []).filter((c) => hit(c.title, c.id) && (!activeAttention || ATTENTION[activeAttention](c)))
  const sessions = (view?.sessions ?? []).filter((s) => hit(s.title, s.id))
  const invalidRow = (f: (typeof invalid)[number]) => (
    <button
      key={f.file}
      type="button"
      data-nav
      className="l-row w-full text-left"
      style={{ paddingLeft: 8 }}
      title={fileProblemText(t, f.problem)}
      data-testid="invalid-file"
      onClick={() => toast({ tone: 'error', title: t('left.invalidTitle', { file: f.file.replace(/^(concepts|claims)\//, '') }), detail: fileProblemText(t, f.problem) })}
    >
      <TriangleAlert className="w-3.5 h-3.5 text-danger shrink-0" />
      <span className="truncate flex-1 text-ui text-fg-2">{f.file.replace(/^(concepts|claims)\//, '')}</span>
      <span className="text-meta px-1 rounded bg-danger/10 text-danger shrink-0">{t('left.invalid')}</span>
    </button>
  )
  const none = !!q && !concepts.length && !invalid.length && !raws.length && !claims.length && !sessions.length
  const shown = (hits: number, total: number) => (q ? `${hits}/${total}` : total)
  // A drop anywhere in the window lands here: show where the files went, even when Sources is folded or the filter hides them.
  const onImported = useRef<(d: ImportedDetail) => void>(() => {})
  useEffect(() => { onImported.current = ({ files, total }) => {
    if (folded['raw']) fold('raw')
    const hidden = !!q && files.some((f) => !hit(baseName(f), f))
    toast({
      tone: files.length === total ? 'success' : 'warn',
      title: t('left.imported', { done: files.length, total }),
      ...(hidden ? { action: { label: t('left.clearFilter'), run: () => setFilter('') } } : {})
    })
  } })
  useEffect(() => {
    const on = (e: Event) => onImported.current((e as CustomEvent<ImportedDetail>).detail)
    window.addEventListener(IMPORTED_EVENT, on)
    return () => window.removeEventListener(IMPORTED_EVENT, on)
  }, [])
  const importFailed = () => toast({ tone: 'warn', title: t('left.importFailed') })

  return (
    <div
      className="h-full flex flex-col bg-sidebar"
    >
      <div className="h-9 px-2.5 flex items-center border-b border-line-subtle shrink-0">
        <span className="text-meta font-medium text-fg-2" title={t('left.titleTip', { key: modLabel('1') })}>
          {t('left.title')}
        </span>
        {view && (
          <button className="l-btn ml-auto px-2 text-ui text-accent-soft" onClick={() => void window.sinter.ingest.pick().then(reportImport).catch(importFailed)}>
            + {t('left.ingest')}
          </button>
        )}
      </div>

      {view && (
        <div
          ref={tree}
          className="flex-1 overflow-y-auto px-2 py-2 space-y-4"
          data-testid="left-tree"
          onKeyDown={(e) => {
            // ↑ / ↓ move between the rows; Enter on a row opens it (it is a button); Esc in the filter clears it.
            const typing = e.target instanceof HTMLElement && !e.target.dataset.filter && e.target.closest('input, textarea, select')
            if (e.key === 'Escape' && q && e.target instanceof HTMLElement && e.target.dataset.filter) return setFilter('')
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            // R-DESK-13: a text box other than the filter (renaming a session) keeps its own arrow keys.
            if (typing) return
            const rows = navRows(tree.current)
            if (!rows.length) return
            e.preventDefault()
            const at = rows.indexOf(document.activeElement as HTMLElement)
            const next = e.key === 'ArrowDown' ? (at < 0 ? 0 : Math.min(rows.length - 1, at + 1)) : at < 0 ? rows.length - 1 : Math.max(0, at - 1)
            rows[next]!.focus()
          }}
        >
          <div className="relative">
            <input
              data-filter
              className="l-input !mt-0 pr-7"
              aria-label={t('left.filter')}
              placeholder={t('left.filter')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {filter && (
              <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg" aria-label={t('left.clearFilter')} title={t('left.clearFilter')} onClick={() => {
                  setFilter('')
                  document.querySelector<HTMLElement>('[data-filter]')?.focus()
                }}>
                ×
              </button>
            )}
          </div>
          {none && (
            <p className="px-2 text-meta text-fg-3" data-testid="left-no-match">
              {t('left.noMatch', { query: filter.trim() })}
            </p>
          )}
          <button
            data-nav
            className={`l-row w-full text-left ${active.id === 'index' ? 'active' : ''}`}
            onClick={() => useLearning.getState().show({ id: 'index', title: t('left.index'), data: 'index' })}
          >
            <BookOpen className="w-3.5 h-3.5 text-accent-fg shrink-0" />
            <span className="font-medium text-ui flex-1" title="INDEX.md">{t('left.index')}</span>
            <span className="font-mono-num text-2xs text-mastered">
              {view.masteredCount}/{view.concepts.length}
            </span>
          </button>

          <div>
            <SectionHeader
              id="concepts"
              label={t('left.concepts')}
              folded={isFolded('concepts')}
              onToggle={() => fold('concepts')}
              count={shown(concepts.length, view.concepts.length)}
              extra={
                <>
                  <button className="text-fg-3 hover:text-fg" title={t('desk.newConcept')} aria-label={t('desk.newConcept')} onClick={() => useNewConcept.getState().show()}>
                    <Plus className="w-3 h-3" />
                  </button>
                  {allInvalid.filter((f) => !isClaimFile(f)).length > 0 && (
                    <>
                      {' · '}
                      <span className="text-danger inline-flex items-center gap-0.5" title={t('left.invalidCount', { count: allInvalid.filter((f) => !isClaimFile(f)).length })}>
                        <TriangleAlert className="w-3 h-3" />
                        {allInvalid.filter((f) => !isClaimFile(f)).length}
                      </span>
                    </>
                  )}
                </>
              }
            />
            <div className="space-y-0.5" id="left-concepts" hidden={isFolded('concepts')}>
              {!view.concepts.length && !invalidConcepts.length && !q && (
                <button type="button" className="w-full rounded-md border border-dashed border-line p-2 text-meta text-fg-3 hover:text-fg text-left" onClick={() => useNewConcept.getState().show()}>
                  {t('left.emptyConcepts')}
                </button>
              )}
              {concepts.map((c) => (
                <button
                  key={c.file}
                  data-nav
                  onClick={() => useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' })}
                  className={`l-row w-full text-left ${active.id === c.id ? 'active' : ''}`}
                  style={{ paddingLeft: 8 + c.depth * 12 }}
                  title={c.file}
                >
                  <StatusIcon status={c.status} />
                  <span className="truncate flex-1 text-ui">{c.title}</span>
                  <span className="font-mono-num text-2xs text-fg-3">{c.id}</span>
                </button>
              ))}
              {invalidConcepts.map(invalidRow)}
            </div>
          </div>

          <div>
            <SectionHeader
              id="raw"
              label={t('left.raw')}
              folded={isFolded('raw')}
              onToggle={() => fold('raw')}
              count={shown(raws.length, view.raw.length)}
              extra={
                <>
                  {pending.length > 1 && (
                    <button className="normal-case text-accent-soft hover:text-fg" onClick={() => pending.forEach((f) => void window.sinter.ingest.file(f.file).catch(importFailed))}>
                      {t('ingest.all', { count: pending.length })}
                    </button>
                  )}
                <button
                  className="text-fg-3 hover:text-fg"
                  title={t('sources.open.ledger')}
                  aria-label={t('sources.open.ledger')}
                  onClick={() => useLearning.getState().show({ id: LEDGER_TAB_ID, title: t('sources.ledger.title'), data: 'ledger' })}
                >
                  <BookMarked className="w-3 h-3" />
                </button>
                </>
              }
            />
            <div className="space-y-0.5" id="left-raw" hidden={isFolded('raw')}>
              {!view.raw.length && !q && (
                <button type="button" className="w-full rounded-md border border-dashed border-line p-2 text-meta text-fg-3 hover:text-fg text-left" onClick={() => void window.sinter.ingest.pick().then(reportImport).catch(importFailed)}>
                  {t('left.emptyRaw')}
                </button>
              )}
              {raws.map((f) => (
                <RawRow key={f.file} file={f} status={ingest.find((i) => i.file === f.file)} Icon={RAW_ICON[f.kind]} active={active.file === f.file} />
              ))}
            </div>
          </div>

          {(
            <div data-testid="claims-section">
              <SectionHeader
                id="claims"
                label={t('claims.list.title')}
                count={shown(claims.length, view.claims.length)}
                folded={isFolded('claims')}
                onToggle={() => fold('claims')}
                extra={
                  <>
                    <button className="text-fg-3 hover:text-fg" title={t('desk.newClaim')} aria-label={t('desk.newClaim')} onClick={() => void newClaim()}>
                      <Plus className="w-3 h-3" />
                    </button>
                    {allInvalid.some(isClaimFile) && (
                      <>
                        {' · '}
                        <span className="text-danger inline-flex items-center gap-0.5" title={t('left.invalidCount', { count: allInvalid.filter(isClaimFile).length })}>
                          <TriangleAlert className="w-3 h-3" />
                          {allInvalid.filter(isClaimFile).length}
                        </span>
                      </>
                    )}
                  </>
                }
              />
              <div className="space-y-0.5" id="left-claims" hidden={isFolded('claims')}>
                <ClaimSummary claims={view.claims} value={activeAttention} onChange={setAttention} />
                {invalidClaims.map(invalidRow)}
                {claims.map((c) => (
                  <button
                    key={c.id}
                    data-nav
                    className={`l-row w-full text-left ${active.id === c.id ? 'active' : ''}`}
                    title={c.file}
                    onClick={() => useLearning.getState().show({ id: c.id, title: c.title, data: 'claim' })}
                  >
                    <Scale className="w-3.5 h-3.5 text-accent-fg shrink-0" />
                    <span className="truncate flex-1 text-ui">{c.title}</span>
                    {c.impact_alert && <span className="text-meta text-danger shrink-0">⚠</span>}
                    <span className="text-meta text-fg-3 shrink-0">{t(`claims.status.${c.status}`)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <SectionHeader id="sessions" label={t('left.sessions')} count={shown(sessions.length, view.sessions.length)} folded={isFolded('sessions')} onToggle={() => fold('sessions')} />
            <div className="space-y-0.5" id="left-sessions" hidden={isFolded('sessions')}>
              {!view.sessions.length && !q && <p className="rounded-md border border-dashed border-line p-2 m-0 text-meta text-fg-3">{t('left.emptySessions')}</p>}
              {sessions.map((s) => (
                <SessionRow key={s.file} session={s} active={active.id === s.id} />
              ))}
            </div>
          </div>
        </div>
      )}

      <ProviderPanel />
    </div>
  )
}

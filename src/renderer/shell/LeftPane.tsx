import { useRef, useState } from 'react'
import { useLearning } from '../store/learning'
import { useNewConcept } from '../store/newConcept'
import { BookMarked, BookOpen, ChevronDown, ChevronRight, File, Plus, FileCode, FileSpreadsheet, FileText, Globe, MessageSquare, Presentation, Scale, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RawKind } from '../../shared/workspace'
import { LEDGER_TAB_ID, parseLinksTabId, parseSourceTabId } from '../source/tab'
import { RawRow } from './RawRow'
import { useWorkspace } from '../store/workspace'
import { fileProblemText } from '../workspace/problems'
import { ProviderPanel } from '../workspace/ProviderPanel'
import { StatusIcon } from '../workspace/StatusIcon'

const RAW_ICON: Record<RawKind, LucideIcon> = { pdf: FileText, docx: FileText, xlsx: FileSpreadsheet, pptx: Presentation, web: Globe, code: FileCode, text: File, other: File }

/** R-DESK-10: a section title that folds its list away and back; what is folded is remembered. */
function SectionHeader({ id, label, count, extra, folded, onToggle }: { id: string; label: string; count: number; extra?: ReactNode; folded: boolean; onToggle: () => void }) {
  return (
    <div className="px-2 mb-1 flex items-center justify-between text-xs font-medium uppercase tracking-wider text-fg-3">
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

const FOLD_KEY = 'sinter.left.folded'
function readFolded(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>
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

export function LeftPane() {
  const { t } = useTranslation()
  const [drag, setDrag] = useState(false)
  const ingest = useLearning((s) => s.ingest)
  const view = useWorkspace((s) => s.view)
  const active = activeTarget(useLearning((s) => s.active))
  const [filter, setFilter] = useState('')
  const [folded, setFolded] = useState(readFolded)
  const tree = useRef<HTMLDivElement>(null)
  const fold = (id: string) =>
    setFolded((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(next))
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

  return (
    <div
      className={`h-full flex flex-col bg-sidebar ${drag ? 'ring-2 ring-inset ring-accent bg-accent/10' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        if (view && e.dataTransfer.files.length) void window.sinter.ingest.importFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="h-8 px-2.5 flex items-center border-b border-line-subtle shrink-0">
        <span className="text-meta font-medium text-fg-2 flex items-center gap-1.5">
          <span className="kbd">⌘1</span>
          <span>{t('left.title')}</span>
        </span>
        {view && (
          <button className="l-btn ml-auto px-2 text-ui text-accent-soft" onClick={() => void window.sinter.ingest.pick()}>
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
            if (e.key === 'Escape' && q && e.target instanceof HTMLInputElement) return setFilter('')
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            const rows = navRows(tree.current)
            if (!rows.length) return
            e.preventDefault()
            const at = rows.indexOf(document.activeElement as HTMLElement)
            const next = e.key === 'ArrowDown' ? (at < 0 ? 0 : Math.min(rows.length - 1, at + 1)) : Math.max(0, at - 1)
            rows[next]!.focus()
          }}
        >
          <input
            className="l-input !mt-0"
            aria-label={t('left.filter')}
            placeholder={t('left.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            data-nav
            className={`l-row w-full text-left ${active.id === 'index' ? 'active' : ''}`}
            onClick={() => useLearning.getState().show({ id: 'index', title: 'INDEX.md', data: 'index' })}
          >
            <BookOpen className="w-3.5 h-3.5 text-accent-fg shrink-0" />
            <span className="font-medium text-ui flex-1">INDEX.md</span>
            <span className="font-mono-num text-2xs text-mastered">
              {view.masteredCount}/{view.concepts.length}
            </span>
          </button>

          <div>
            <SectionHeader
              id="concepts"
              label="concepts/ (SSOT)"
              folded={isFolded('concepts')}
              onToggle={() => fold('concepts')}
              count={view.concepts.length}
              extra={
                <>
                  <button className="text-fg-3 hover:text-fg" title={t('desk.newConcept')} aria-label={t('desk.newConcept')} onClick={() => useNewConcept.getState().show()}>
                    <Plus className="w-3 h-3" />
                  </button>
                  {view.invalid.length > 0 && (
                    <>
                      {' · '}
                      <span className="text-danger inline-flex items-center gap-0.5" title={t('left.invalidCount', { count: view.invalid.length })}>
                        <TriangleAlert className="w-3 h-3" />
                        {view.invalid.length}
                      </span>
                    </>
                  )}
                </>
              }
            />
            <div className="space-y-0.5" id="left-concepts" hidden={isFolded('concepts')}>
              {view.concepts.filter((c) => hit(c.title, c.slug, c.id)).map((c) => (
                <button
                  key={c.file}
                  data-nav
                  onClick={() => useLearning.getState().show({ id: c.id, title: c.slug + '.md', data: 'concept' })}
                  className={`l-row w-full text-left ${active.id === c.id ? 'active' : ''}`}
                  style={{ paddingLeft: 8 + c.depth * 12 }}
                  title={c.file}
                >
                  <StatusIcon status={c.status} />
                  <span className="truncate flex-1 text-ui">{c.title}</span>
                  <span className="font-mono-num text-2xs text-fg-3">{c.id}</span>
                </button>
              ))}
              {view.invalid.map((f) => (
                <div key={f.file} className="l-row" style={{ paddingLeft: 8 }} title={fileProblemText(t, f.problem)} data-testid="invalid-file">
                  <TriangleAlert className="w-3.5 h-3.5 text-danger shrink-0" />
                  <span className="truncate flex-1 text-ui text-fg-2">{f.file.replace(/^concepts\//, '')}</span>
                  <span className="text-meta px-1 rounded bg-danger/10 text-danger shrink-0">{t('left.invalid')}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <SectionHeader
              id="raw"
              label="raw/"
              folded={isFolded('raw')}
              onToggle={() => fold('raw')}
              count={view.raw.length}
              extra={
                <>
                  {pending.length > 1 && (
                    <button className="normal-case text-accent-soft hover:text-fg" onClick={() => pending.forEach((f) => void window.sinter.ingest.file(f.file))}>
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
              {view.raw.filter((f) => hit(f.name, f.file)).map((f) => (
                <RawRow key={f.file} file={f} status={ingest.find((i) => i.file === f.file)} Icon={RAW_ICON[f.kind]} active={active.file === f.file} />
              ))}
            </div>
          </div>

          {view.claims.length > 0 && (
            <div data-testid="claims-section">
              <SectionHeader id="claims" label={t('claims.list.title')} count={view.claims.length} folded={isFolded('claims')} onToggle={() => fold('claims')} />
              <div className="space-y-0.5" id="left-claims" hidden={isFolded('claims')}>
                {view.claims.filter((c) => hit(c.title, c.id)).map((c) => (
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
            <SectionHeader id="sessions" label="sessions/" count={view.sessions.length} folded={isFolded('sessions')} onToggle={() => fold('sessions')} />
            <div className="space-y-0.5" id="left-sessions" hidden={isFolded('sessions')}>
              {view.sessions.filter((s) => hit(s.title, s.id)).map((s) => (
                <button key={s.file} data-nav onClick={() => void useLearning.getState().openSession(s.id)} className={`l-row w-full text-left ${active.id === s.id ? 'active' : ''}`} title={s.file}>
                  <MessageSquare className="w-3.5 h-3.5 text-accent-fg shrink-0" />
                  <span className="truncate flex-1 text-ui">{s.title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ProviderPanel />
    </div>
  )
}

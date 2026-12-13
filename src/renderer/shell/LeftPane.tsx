import { useState } from 'react'
import { useLearning } from '../store/learning'
import { taskProblemText } from '../workspace/problems'
import { BookMarked, BookOpen, File, Link2, FileCode, FileSpreadsheet, FileText, Globe, MessageSquare, Presentation, Scale, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RawKind } from '../../shared/workspace'
import { LEDGER_TAB_ID, linksTabId } from '../source/tab'
import { useWorkspace } from '../store/workspace'
import { fileProblemText } from '../workspace/problems'
import { ProviderPanel } from '../workspace/ProviderPanel'
import { StatusIcon } from '../workspace/StatusIcon'

const RAW_ICON: Record<RawKind, LucideIcon> = { pdf: FileText, docx: FileText, xlsx: FileSpreadsheet, pptx: Presentation, web: Globe, code: FileCode, text: File, other: File }

function SectionHeader({ label, count, extra }: { label: string; count: number; extra?: ReactNode }) {
  return (
    <div className="px-2 mb-1 flex items-center justify-between text-xs font-medium uppercase tracking-wider text-fg-3">
      <span>{label}</span>
      <span className="font-mono-num whitespace-nowrap flex items-center gap-1">
        {count}
        {extra}
      </span>
    </div>
  )
}

export function LeftPane() {
  const { t } = useTranslation()
  const [drag, setDrag] = useState(false)
  const ingest = useLearning((s) => s.ingest)
  const view = useWorkspace((s) => s.view)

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
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4" data-testid="left-tree">
          <button className="l-row w-full text-left" onClick={() => useLearning.getState().show({ id: 'index', title: 'INDEX.md', data: 'index' })}>
            <BookOpen className="w-3.5 h-3.5 text-accent-fg shrink-0" />
            <span className="font-medium text-[12.5px] flex-1">INDEX.md</span>
            <span className="font-mono-num text-2xs text-mastered">
              {view.masteredCount}/{view.concepts.length}
            </span>
          </button>

          <div>
            <SectionHeader
              label="concepts/ (SSOT)"
              count={view.concepts.length}
              extra={
                view.invalid.length > 0 && (
                  <>
                    {' · '}
                    <span className="text-danger inline-flex items-center gap-0.5" title={t('left.invalidCount', { count: view.invalid.length })}>
                      <TriangleAlert className="w-3 h-3" />
                      {view.invalid.length}
                    </span>
                  </>
                )
              }
            />
            <div className="space-y-0.5">
              {view.concepts.map((c) => (
                <button
                  key={c.file}
                  onClick={() => useLearning.getState().show({ id: c.id, title: c.slug + '.md', data: 'concept' })}
                  className="l-row w-full text-left"
                  style={{ paddingLeft: 8 + c.depth * 12 }}
                  title={c.file}
                >
                  <StatusIcon status={c.status} />
                  <span className="truncate flex-1 text-[12.5px]">{c.title}</span>
                  <span className="font-mono-num text-2xs text-fg-3">{c.id}</span>
                </button>
              ))}
              {view.invalid.map((f) => (
                <div key={f.file} className="l-row" style={{ paddingLeft: 8 }} title={fileProblemText(t, f.problem)} data-testid="invalid-file">
                  <TriangleAlert className="w-3.5 h-3.5 text-danger shrink-0" />
                  <span className="truncate flex-1 text-[12.5px] text-fg-2">{f.file.replace(/^concepts\//, '')}</span>
                  <span className="text-[9.5px] px-1 rounded bg-danger/10 text-danger shrink-0">{t('left.invalid')}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <SectionHeader
              label="raw/"
              count={view.raw.length}
              extra={
                <button
                  className="text-fg-3 hover:text-fg"
                  title={t('sources.open.ledger')}
                  aria-label={t('sources.open.ledger')}
                  onClick={() => useLearning.getState().show({ id: LEDGER_TAB_ID, title: t('sources.ledger.title'), data: 'ledger' })}
                >
                  <BookMarked className="w-3 h-3" />
                </button>
              }
            />
            <div className="space-y-0.5">
              {view.raw.map((f) => {
                const Icon = RAW_ICON[f.kind]
                const status = ingest.find((i) => i.file === f.file)
                return (
                  <div key={f.file} className="l-row" title={f.file}>
                    <Icon className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                    <span className="truncate flex-1 text-ui">{f.name}</span>
                    {f.indexed && (
                      <button
                        className="text-fg-3 hover:text-fg shrink-0"
                        title={t('sources.open.links')}
                        aria-label={`${t('sources.open.links')} · ${f.name}`}
                        onClick={() => useLearning.getState().show({ id: linksTabId(f.file), title: f.name, data: 'links' })}
                      >
                        <Link2 className="w-3 h-3" />
                      </button>
                    )}
                    {f.render && !status && (
                      <span
                        className="text-meta text-exploring shrink-0"
                        data-testid="render-problem"
                        title={`${t('render.summary', { pages: f.render.pages.join(', ') })} ${t(`render.cause.${f.render.cause}`, { pdf_pages: f.render.pdf_pages, slides: f.render.slides })}`}
                      >
                        ⚠ {t('render.chip', { count: f.render.pages.length })}
                      </span>
                    )}
                    {status && (
                      <button
                        className="text-meta text-accent-soft"
                        disabled={status.state !== 'failed'}
                        title={status.problem && taskProblemText(t, status.problem)}
                        onClick={() => void window.sinter.ingest.file(f.file)}
                      >
                        {t('ingest.' + status.state)} {status.progress && `${status.progress.done}/${status.progress.total}`}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {view.claims.length > 0 && (
            <div data-testid="claims-section">
              <SectionHeader label={t('claims.list.title')} count={view.claims.length} />
              <div className="space-y-0.5">
                {view.claims.map((c) => (
                  <button
                    key={c.id}
                    className="l-row w-full text-left"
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
            <SectionHeader label="sessions/" count={view.sessions.length} />
            <div className="space-y-0.5">
              {view.sessions.map((s) => (
                <button key={s.file} onClick={() => void useLearning.getState().openSession(s.id)} className="l-row w-full text-left" title={s.file}>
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

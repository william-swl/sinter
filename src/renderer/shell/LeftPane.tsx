import { BookOpen, File, FileCode, FileText, Globe, MessageSquare, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RawKind } from '../../shared/workspace'
import { useWorkspace } from '../store/workspace'
import { fileProblemText } from '../workspace/problems'
import { ProviderPanel } from '../workspace/ProviderPanel'
import { StatusIcon } from '../workspace/StatusIcon'

const RAW_ICON: Record<RawKind, LucideIcon> = { pdf: FileText, web: Globe, code: FileCode, text: File, other: File }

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
  const view = useWorkspace((s) => s.view)

  return (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="h-8 px-2.5 flex items-center border-b border-line-subtle shrink-0">
        <span className="text-meta font-medium text-fg-2 flex items-center gap-1.5">
          <span className="kbd">⌘1</span>
          <span>{t('left.title')}</span>
        </span>
      </div>

      {view && (
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4" data-testid="left-tree">
          <div className="l-row">
            <BookOpen className="w-3.5 h-3.5 text-accent-fg shrink-0" />
            <span className="font-medium text-[12.5px] flex-1">INDEX.md</span>
            <span className="font-mono-num text-2xs text-mastered">
              {view.masteredCount}/{view.concepts.length}
            </span>
          </div>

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
                <div key={c.file} className="l-row" style={{ paddingLeft: 8 + c.depth * 12 }} title={c.file}>
                  <StatusIcon status={c.status} />
                  <span className="truncate flex-1 text-[12.5px]">{c.title}</span>
                  <span className="font-mono-num text-2xs text-fg-3">{c.id}</span>
                </div>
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
            <SectionHeader label="raw/" count={view.raw.length} />
            <div className="space-y-0.5">
              {view.raw.map((f) => {
                const Icon = RAW_ICON[f.kind]
                return (
                  <div key={f.file} className="l-row" title={f.file}>
                    <Icon className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                    <span className="truncate flex-1 text-ui">{f.name}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <div>
            <SectionHeader label="sessions/" count={view.sessions.length} />
            <div className="space-y-0.5">
              {view.sessions.map((s) => (
                <div key={s.file} className="l-row" title={s.file}>
                  <MessageSquare className="w-3.5 h-3.5 text-accent-fg shrink-0" />
                  <span className="truncate flex-1 text-ui">{s.title}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ProviderPanel />
    </div>
  )
}

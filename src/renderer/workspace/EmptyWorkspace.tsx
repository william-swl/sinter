import { modLabel } from '../../shared/shortcuts'
import { Folder, FolderOpen, FolderPlus, FolderX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'

/** First run / no workspace open (prototype `empty-workspace`, confirmed for 1A). */
export function EmptyWorkspace() {
  const { t } = useTranslation()
  const recent = useWorkspace((s) => s.recent)
  const { openFolder, newWorkspace, openRecent, removeRecent } = useWorkspace.getState()

  return (
    <section className="flex-1 min-h-0 overflow-y-auto bg-canvas" data-testid="empty-workspace">
      <div className="min-h-full flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[460px] animate-view-in">
          <div className="flex items-center gap-2.5 mb-5">
            <span className="w-8 h-8 shrink-0 rounded-[9px] flex items-center justify-center text-title font-semibold text-on-accent bg-linear-135 from-accent to-review">S</span>
            <div>
              <h1 className="text-title font-semibold tracking-[-0.02em]">{t('empty.title')}</h1>
              <p className="text-ui text-fg-2">{t('empty.subtitle')}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-6">
            <button type="button" onClick={() => void newWorkspace()} className="soft-card border border-line-subtle bg-surface p-3.5 text-left flex flex-col justify-start">
              <span className="flex items-center gap-2 text-ui font-medium text-fg">
                <FolderPlus className="w-4 h-4 text-accent-fg" />
                {t('workspace.newWorkspace')}
              </span>
              <span className="block mt-1 text-dense text-fg-2 leading-snug">{t('empty.newHint')}</span>
            </button>
            <button type="button" onClick={() => void openFolder()} className="soft-card border border-line-subtle bg-surface p-3.5 text-left flex flex-col justify-start">
              <span className="flex items-center justify-between text-ui font-medium text-fg">
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-accent-fg" />
                  {t('workspace.openFolder')}
                </span>
                <span className="kbd">{modLabel('O')}</span>
              </span>
              <span className="block mt-1 text-dense text-fg-2 leading-snug">{t('empty.openHint')}</span>
            </button>
          </div>

          {recent.length > 0 && (
            <>
              <h2 className="px-1 mb-1.5 text-xs font-medium uppercase tracking-wider text-fg-3">{t('empty.recent')}</h2>
              <div className="space-y-0.5">
                {recent.map((r) =>
                  r.exists ? (
                    <button key={r.root} type="button" className="l-row justify-between h-auto py-1.5" onClick={() => void openRecent(r.root)}>
                      <span className="flex items-center gap-2 min-w-0">
                        <Folder className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                        <span className="min-w-0">
                          <span className="block truncate text-ui text-fg">{r.name}</span>
                          <span className="block truncate font-mono-num text-xs text-fg-3">{r.displayPath}</span>
                        </span>
                      </span>
                      <span className="text-xs text-fg-3 shrink-0">{t('empty.conceptCount', { count: r.conceptCount })}</span>
                    </button>
                  ) : (
                    <div key={r.root} className="l-row justify-between h-auto py-1.5 hover:bg-transparent" title={r.displayPath}>
                      <span className="flex items-center gap-2 min-w-0">
                        <FolderX className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                        <span className="min-w-0">
                          <span className="block truncate text-ui text-fg-3 line-through">{r.name}</span>
                          <span className="block truncate font-mono-num text-xs text-fg-3">{r.displayPath}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs text-danger">{t('empty.missing')}</span>
                        <button type="button" className="l-btn h-6 px-1.5 text-meta" onClick={() => void removeRecent(r.root)}>
                          {t('empty.remove')}
                        </button>
                      </span>
                    </div>
                  )
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

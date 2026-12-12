import { ChevronsUpDown, FolderOpen, FolderPlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'

/** Top-bar workspace switcher (prototype `workspace-menu`). */
export function WorkspaceMenu() {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const recent = useWorkspace((s) => s.recent)
  const { openFolder, newWorkspace, openRecent } = useWorkspace.getState()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const run = (action: () => unknown) => () => {
    setOpen(false)
    void action()
  }

  return (
    <div className="relative" ref={ref}>
      <button type="button" className="l-btn l-btn-subtle h-7 px-2 gap-1.5" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="w-4 h-4 rounded-[4px] flex items-center justify-center text-2xs font-semibold text-on-accent bg-linear-135 from-accent to-review">S</span>
        <span className="font-medium text-ui tracking-tight truncate max-w-[140px]">{view?.name ?? t('workspace.none')}</span>
        <ChevronsUpDown className="w-3 h-3 text-fg-3" />
      </button>

      {open && (
        <div role="menu" className="absolute left-0 top-9 w-64 rounded-xl p-1.5 z-50 animate-modal soft-modal border border-line">
          <div className="px-2 py-1 text-2xs font-medium uppercase tracking-wider text-fg-3">{t('workspace.menuTitle')}</div>
          <div className="space-y-0.5 mt-0.5">
            {recent
              .filter((r) => r.exists)
              .map((r) => (
                <button
                  key={r.root}
                  type="button"
                  role="menuitem"
                  title={r.displayPath}
                  className={`l-row justify-between ${r.root === view?.root ? 'active' : ''}`}
                  onClick={run(() => r.root !== view?.root && openRecent(r.root))}
                >
                  <span className="truncate text-ui">{r.name}</span>
                  <span className="font-mono-num text-2xs text-fg-3">{t('workspace.conceptCountShort', { count: r.conceptCount })}</span>
                </button>
              ))}
          </div>
          <div className="my-1.5 border-t border-line-subtle" />
          <button type="button" role="menuitem" className="l-row justify-between" onClick={run(openFolder)}>
            <span className="flex items-center gap-2 text-ui">
              <FolderOpen className="w-3.5 h-3.5 text-fg-3" />
              {t('workspace.openFolder')}
            </span>
            <span className="kbd">⌘O</span>
          </button>
          <button type="button" role="menuitem" className="l-row" onClick={run(newWorkspace)}>
            <span className="flex items-center gap-2 text-ui">
              <FolderPlus className="w-3.5 h-3.5 text-fg-3" />
              {t('workspace.newWorkspace')}
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

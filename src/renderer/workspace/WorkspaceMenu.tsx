import { modLabel } from '../../shared/shortcuts'
import { ChevronsUpDown, FolderOpen, FolderPlus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'

/** Top-bar workspace switcher (prototype `workspace-menu`). */
export function WorkspaceMenu() {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const recent = useWorkspace((s) => s.recent)
  const { openFolder, newWorkspace, openRecent, removeRecent } = useWorkspace.getState()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    // ↑ / ↓ work at once: focus starts on the current workspace, or the first entry.
    const items = ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]')
    ;(ref.current?.querySelector<HTMLElement>('[role=menuitem].active') ?? items?.[0])?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    // Tabbing out of the menu closes it, so focus never lands behind an open list.
    // Judged after the focus has settled: it must be on something real outside the menu, not merely between two of its buttons.
    let settle: ReturnType<typeof setTimeout> | undefined
    const onFocusOut = () => {
      clearTimeout(settle)
      settle = setTimeout(() => {
        const now = document.activeElement
        if (now && now !== document.body && !ref.current?.contains(now)) setOpen(false)
      }, 0)
    }
    const el = ref.current
    el?.addEventListener('focusout', onFocusOut)
    
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(settle)
      el?.removeEventListener('focusout', onFocusOut)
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
      <button ref={trigger} type="button" className="l-btn l-btn-subtle h-7 px-2 gap-1.5" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="w-4 h-4 rounded-[4px] flex items-center justify-center text-2xs font-semibold text-on-accent bg-linear-135 from-accent to-review">S</span>
        <span className="font-medium text-ui tracking-tight truncate max-w-[140px]">{view?.name ?? t('workspace.none')}</span>
        <ChevronsUpDown className="w-3 h-3 text-fg-3" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-9 w-64 rounded-xl p-1.5 z-50 animate-modal soft-modal border border-line"
          onKeyDown={(e) => {
            // ↑ / ↓ move through the entries; Enter opens the one in focus (every entry is a button).
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
            if (!items.length) return
            e.preventDefault()
            const at = items.indexOf(document.activeElement as HTMLElement)
            items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]!.focus()
          }}
        >
          {recent.length > 0 && <div className="px-2 py-1 text-2xs font-medium tracking-wider text-fg-3">{t('workspace.menuTitle')}</div>}
          <div className="space-y-0.5 mt-0.5 max-h-72 overflow-y-auto">
            {recent.map((r) =>
              r.exists ? (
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
              ) : (
                // A folder that is gone: shown struck through, and can be dropped from the list right here.
                <div key={r.root} className="l-row justify-between hover:!bg-transparent" title={r.displayPath} data-testid="missing-workspace">
                  <span className="truncate text-ui text-fg-3 line-through">{r.name}</span>
                  <button type="button" role="menuitem" className="l-btn l-btn-sm !px-1.5" aria-label={`${t('empty.remove')} ${r.name}`} onClick={() =>
                      void Promise.resolve(removeRecent(r.root)).then(() =>
                        // Focus goes to a neighbour instead of vanishing with the removed entry.
                        requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus())
                      )
                    }>
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            )}
          </div>
          {recent.length > 0 && <div className="my-1.5 border-t border-line-subtle" />}
          <button type="button" role="menuitem" className="l-row justify-between" onClick={run(openFolder)}>
            <span className="flex items-center gap-2 text-ui">
              <FolderOpen className="w-3.5 h-3.5 text-fg-3" />
              {t('workspace.openFolder')}
            </span>
            <span className="kbd">{modLabel('O')}</span>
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

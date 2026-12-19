import { isMod } from '../shared/shortcuts'
import { SettingsDialog } from './settings/SettingsDialog'
import { useSettingsDialog } from './store/settings'
import { draftIds, guard, useDrafts } from './editor/drafts'
import { Actions } from './overlays/Actions'
import { ClaimDraftDialog } from './claims/ClaimDraftDialog'
import { DraftPrompt } from './editor/ConceptEditor'
import { useLearning } from './store/learning'
import { Toasts } from './shell/Toasts'
import { GlobalDrop } from './shell/GlobalDrop'
import { CompilerPill } from './shell/CompilerPill'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels'
import { CenterPane } from './shell/CenterPane'
import { LeftPane, navRows } from './shell/LeftPane'
import { NewConceptDialog } from './overlays/NewConceptDialog'
import { RightPane } from './shell/RightPane'
import { StatusBar } from './shell/StatusBar'
import { TopBar } from './shell/TopBar'
import { usePaneShortcuts, useShellLayout, type PaneId } from './shell/layout'
import { useWorkspace } from './store/workspace'
import { useTheme } from './theme'
import { EmptyWorkspace } from './workspace/EmptyWorkspace'

export function App() {
  const { theme, toggleTheme } = useTheme()
  const ready = useWorkspace((s) => s.ready)
  const hasWorkspace = useWorkspace((s) => s.view !== null)
  const layout = useShellLayout(ready && hasWorkspace)

  useEffect(() => useWorkspace.getState().init(), [])

  const root = useWorkspace((s) => s.view?.root)
  const [queueRequest, setQueueRequest] = useState(0)
  useEffect(() => {
    if (!root) return
    const off = useLearning.getState().init()
    return () => {
      off()
      useLearning.getState().reset()
    }
  }, [root])

  useEffect(() => {
    const off = window.sinter.on('desktop:confirm-exit', () => {
      void guard().then((ok) => window.sinter.exitDecision(ok))
    })
    const unsub = useDrafts.subscribe((next, prev) => {
      const dirty = draftIds(next).length > 0
      if (dirty !== draftIds(prev).length > 0) window.sinter.dirty(dirty)
    })
    return () => {
      off()
      unsub()
    }
  }, [])
  // ⌘O opens a folder from anywhere (prototype shortcut).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (isMod(e) && !e.shiftKey && !e.altKey && e.key === ',') {
        e.preventDefault()
        useSettingsDialog.getState().show()
      }
      if (isMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void useWorkspace.getState().openFolder()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const persisted = useDefaultLayout({ id: 'sinter-shell', storage: localStorage })
  const [focused, setFocused] = useState<PaneId>('center')
  const paneEls = useRef<Record<PaneId, HTMLElement | null>>({ left: null, center: null, right: null })

  const { expand } = layout
  const focusPane = useCallback(
    (pane: PaneId) => {
      if (pane !== 'center') expand(pane)
      setFocused(pane)
      paneEls.current[pane]?.focus()
    },
    [expand]
  )
  // ⌘K's "New question" opens the queue the same way the empty session screen does.
  useEffect(() => {
    const open = () => {
      setQueueRequest((n) => n + 1)
      focusPane('right')
    }
    window.addEventListener('sinter:openQueue', open)
    return () => window.removeEventListener('sinter:openQueue', open)
  }, [focusPane])
  const { toggle: toggleSide } = layout
  const hasTab = useLearning((s) => !!s.active)
  useEffect(() => window.sinter.canCloseTab(hasWorkspace && hasTab), [hasWorkspace, hasTab])
  const toggleLeft = useCallback(() => toggleSide('left'), [toggleSide])
  const toggleRight = useCallback(() => toggleSide('right'), [toggleSide])
  useEffect(() => window.sinter.on('desktop:menuCommand', command => {
    // A dialog owns the window: the menu does not act behind it, but it brings the dialog back under the keyboard.
    const modal = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')).at(-1)
    if (modal) return modal.contains(document.activeElement) ? undefined : modal.focus()
    if (command === 'open') void useWorkspace.getState().openFolder()
    else if (command === 'create') void useWorkspace.getState().newWorkspace()
    else if (command === 'settings') useSettingsDialog.getState().show()
    else if (hasWorkspace) toggleSide(command)
  }), [toggleSide, hasWorkspace])
  usePaneShortcuts(focusPane, hasWorkspace ? toggleLeft : undefined, hasWorkspace ? toggleRight : undefined)

  const pane = (id: PaneId, children: ReactNode) => (
    <section
      ref={(el) => {
        paneEls.current[id] = el
      }}
      tabIndex={-1}
      data-pane={id}
      data-focused={focused === id}
      onFocus={() => setFocused(id)}
      onKeyDown={(e) => {
        // R-DESK-13: right after ⌘1 the pane itself has focus; ↑ / ↓ move into its first row.
        if (id !== 'left' || e.target !== e.currentTarget || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
        const first = navRows(e.currentTarget)[0]
        if (!first) return
        e.preventDefault()
        first.focus()
      }}
      className="pane-shell h-full outline-none"
    >
      {children}
    </section>
  )

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden select-none">
      <Toasts />
      {hasWorkspace && <GlobalDrop />}
      <SettingsDialog />
      <DraftPrompt />
      <NewConceptDialog />
      <ClaimDraftDialog />
      <TopBar
        compiler={
          hasWorkspace && (
            <>
              <CompilerPill />
              <Actions key={root} />
            </>
          )
        }
        theme={theme}
        onToggleTheme={toggleTheme}
        showLeftToggle={hasWorkspace}
        showRightToggle={hasWorkspace}
        onToggleLeft={() => layout.toggle('left')}
        onToggleRight={() => layout.toggle('right')}
        leftCollapsed={layout.collapsed.left}
        rightCollapsed={layout.collapsed.right}
      />

      {!ready ? (
        <div className="flex-1 bg-canvas" />
      ) : !hasWorkspace ? (
        <EmptyWorkspace />
      ) : (
        <Group
          orientation="horizontal"
          className="flex-1 min-h-0"
          defaultLayout={persisted.defaultLayout}
          onLayoutChanged={layout.narrow ? undefined : persisted.onLayoutChanged}
        >
          <Panel
            id="left"
            panelRef={layout.leftRef}
            defaultSize={240}
            minSize={200}
            maxSize={360}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={() => layout.syncCollapsed('left')}
          >
            {pane('left', <LeftPane key={root} />)}
          </Panel>
          <Separator className="pane-resize-handle" />
          <Panel id="center" minSize={320}>
            {pane(
              'center',
              <CenterPane
                key={root}
                onOpenQueue={() => {
                  setQueueRequest((n) => n + 1)
                  focusPane('right')
                }}
              />
            )}
          </Panel>
          <Separator className="pane-resize-handle" />
          <Panel
            id="right"
            panelRef={layout.rightRef}
            defaultSize={320}
            minSize={280}
            maxSize={440}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={() => layout.syncCollapsed('right')}
          >
            {pane('right', <RightPane key={root} queueRequest={queueRequest} />)}
          </Panel>
        </Group>
      )}

      <StatusBar />
    </div>
  )
}

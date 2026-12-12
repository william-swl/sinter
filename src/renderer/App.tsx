import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels'
import { CenterPane } from './shell/CenterPane'
import { LeftPane } from './shell/LeftPane'
import { RightPane } from './shell/RightPane'
import { StatusBar } from './shell/StatusBar'
import { TopBar } from './shell/TopBar'
import { usePaneShortcuts, useShellLayout, type PaneId } from './shell/layout'
import { useTheme } from './theme'

export function App() {
  const { theme, toggleTheme } = useTheme()
  const layout = useShellLayout()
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
  usePaneShortcuts(focusPane)

  const pane = (id: PaneId, children: ReactNode) => (
    <section
      ref={(el) => {
        paneEls.current[id] = el
      }}
      tabIndex={-1}
      data-pane={id}
      data-focused={focused === id}
      onFocus={() => setFocused(id)}
      className="pane-shell h-full outline-none"
    >
      {children}
    </section>
  )

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden select-none">
      <TopBar
        theme={theme}
        onToggleTheme={toggleTheme}
        showLeftToggle={layout.narrow || layout.collapsed.left}
        showRightToggle={layout.narrow || layout.collapsed.right}
        onToggleLeft={() => layout.toggle('left')}
        onToggleRight={() => layout.toggle('right')}
      />

      <Group
        orientation="horizontal"
        className="flex-1 min-h-0"
        defaultLayout={persisted.defaultLayout}
        onLayoutChanged={persisted.onLayoutChanged}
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
          {pane('left', <LeftPane />)}
        </Panel>
        <Separator className="pane-resize-handle" />
        <Panel id="center" minSize={320}>
          {pane('center', <CenterPane />)}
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
          {pane('right', <RightPane />)}
        </Panel>
      </Group>

      <StatusBar />
    </div>
  )
}

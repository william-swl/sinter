import { BrowserTab } from '../browser/BrowserTab'
import { ConceptEditor } from '../editor/ConceptEditor'
import { guard, useDrafts } from '../editor/drafts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Workspace, useWorkspaceRef, type TabNode } from 'react-resizable-panels'
import { useTranslation } from 'react-i18next'
import { ChatView } from '../chat/ChatView'
import { NoSession } from '../chat/NoSession'
import { ClaimEditor } from '../claims/ClaimEditor'
import { LedgerView } from '../source/LedgerView'
import { LinksView } from '../source/LinksView'
import { parseLinksTabId } from '../source/tab'
import { SourceView } from '../source/SourceView'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { leaves, restoreLayout, type Kind } from '../dock/layout'

function Session({ id }: { id: string }) {
  const session = useLearning((s) => s.sessions[id])
  const { t } = useTranslation()
  useEffect(() => {
    if (!session) void useLearning.getState().hydrate(id)
  }, [id, session])
  return session ? <ChatView session={session} /> : <span>{t('desk.loading')}</span>
}

export function CenterPane({ onOpenQueue }: { onOpenQueue: () => void }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)!
  const [initial] = useState(() => restoreLayout(view))
  const ref = useWorkspaceRef<Kind>()
  const target = useLearning((s) => s.target)
  const noteDrafts = useDrafts((s) => s.notes)
  const claimDrafts = useDrafts((s) => s.claims)
  // A tab is dirty when its concept or its claim has unsaved text.
  const dirty: Record<string, unknown> = { ...noteDrafts, ...claimDrafts }
  const approved = useRef<string | null>(null)
  const select = useCallback((tab: TabNode<Kind>) => {
    if (useLearning.getState().active?.id !== tab.id) useLearning.setState({ active: tab })
    if (tab.data === 'chat') focus(tab.id)
  }, [])
  const focused = useRef<string | null>(null)
  const [closing, setClosing] = useState<string>()
  function focus(id: string | null) {
    if (focused.current === id) return
    focused.current = id
    void window.sinter.focusSession(id)
  }
  useEffect(() => {
    const dock = ref.current
    if (!dock || !target) return
    const groups = leaves(dock.getModel().root)
    if (groups.some((l) => l.tabs.some((tab) => tab.id === target.id))) dock.selectTab(target.id)
    else if (target.data === 'source') {
      // R-DESK-04: citations open beside the answer; reuse an existing source tabset.
      const sourceTabset = groups.find((l) => l.tabs.some((tab) => tab.data === 'source'))
      if (sourceTabset) dock.addTab(target, { tabsetId: sourceTabset.id, select: true })
      else {
        const tabsetId = dock.getActiveTabsetId() ?? groups[0]?.id
        if (tabsetId) dock.addTab(target, { target: { region: 'right', tabsetId }, select: true, size: '50%' })
      }
    } else dock.addTab(target, { select: true })
    select(target)
  }, [ref, target, select])
  function closeTab(id: string) {
    approved.current = id
    ref.current?.closeTab(id)
    approved.current = null
  }
  function content(tab: TabNode<Kind>) {
    if (tab.data === 'chat')
      return (
        <div className="h-full" onPointerDownCapture={() => select(tab)} onFocusCapture={() => select(tab)}>
          <Session id={tab.id} />
        </div>
      )
    if (tab.data === 'concept')
      return (
        <div className="h-full" onFocusCapture={() => select(tab)}>
          <ConceptEditor id={tab.id} />
        </div>
      )
    if (tab.data === 'index') return <pre className="h-full p-4 whitespace-pre-wrap overflow-auto select-text">{view.indexText}</pre>
    if (tab.data === 'ledger') return <LedgerView />
    if (tab.data === 'claim')
      return (
        <div className="h-full" onFocusCapture={() => select(tab)}>
          <ClaimEditor id={tab.id} />
        </div>
      )
    if (tab.data === 'links') {
      const file = parseLinksTabId(tab.id)
      return file ? <LinksView file={file} /> : null
    }
    if (tab.data === 'source')
      return (
        <div className="h-full" onFocusCapture={() => select(tab)}>
          <SourceView id={tab.id} />
        </div>
      )
    return (
      <BrowserTab
        root={view.root}
        id={tab.id}
        rename={(title) => {
          if (title !== tab.title) ref.current?.updateTab(tab.id, { title })
        }}
      />
    )
  }
  return (
    <>
      <Workspace<Kind>
        workspaceRef={ref}
        defaultModel={initial}
        className="h-full w-full bg-canvas"
        disableDragBetweenApps
        tabsetMinWidth="260px"
        tabsetMinHeight="200px"
        hiddenTabBehavior="keep-mounted"
        classNames={{
          tabset: 'h-full flex flex-col min-h-0 overflow-hidden',
          tabList: 'flex overflow-x-auto',
          tabPanels: 'flex-1 min-h-0',
          header: 'bg-sidebar border-b border-line',
          tab: 'flex shrink-0 items-center gap-2 px-3 h-9 text-ui aria-selected:bg-canvas aria-selected:text-accent-soft',
          dropIndicator: 'bg-accent/20 border border-accent',
          tabContent: 'h-full overflow-hidden'
        }}
        onBeforeModelChange={({ removedTabs, reason }) => {
          if (reason !== 'close') return
          const tab = removedTabs.find((t) => t.id !== approved.current && (t.data === 'chat' || dirty[t.id]))
          if (!tab) return
          if (tab.data === 'chat') setClosing(tab.id)
          else
            void guard([tab.id]).then((ok) => {
              if (ok) closeTab(tab.id)
            })
          return false
        }}
        renderTab={(tab, props) => (
          <div {...props}>
            <span className="truncate max-w-44">
              {tab.title}
              {dirty[tab.id] ? ' •' : ''}
            </span>
            <button
              aria-label={t('desk.close') + ' ' + tab.title}
              className="l-btn"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                if (tab.data === 'chat') setClosing(tab.id)
                else
                  void guard([tab.id]).then((ok) => {
                    if (ok) closeTab(tab.id)
                  })
              }}
            >
              ×
            </button>
          </div>
        )}
        renderEmptyTabset={() => <NoSession onOpenQueue={onOpenQueue} />}
        renderTabContent={content}
        onModelChanged={(model, meta) => {
          void window.sinter.layout(view.root, model)
          if (meta.reason !== 'select' && meta.reason !== 'close') return
          const groups = leaves(model.root)
          const group = groups.find((g) => g.id === ref.current?.getActiveTabsetId()) ?? groups[0]
          const selected = group?.tabs.find((tab) => tab.id === group.selectedId)
          if (selected) select(selected)
          else useLearning.setState({ active: null })
          if (!groups.some((g) => g.tabs.some((tab) => tab.id === focused.current))) focus(null)
        }}
      />
      {closing && (
        <div role="dialog" className="fixed inset-0 z-50 grid place-items-center bg-[var(--backdrop)]">
          <div className="rounded-xl p-5 bg-surface border border-line">
            {t('desk.closeSession')}
            <div className="flex gap-3 mt-4 justify-end">
              <button className="l-btn" onClick={() => setClosing(undefined)}>
                {t('desk.cancel')}
              </button>
              <button
                className="l-btn text-accent-soft"
                onClick={() => {
                  closeTab(closing)
                  setClosing(undefined)
                }}
              >
                {t('desk.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

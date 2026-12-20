import { BrowserTab, forgetPending } from '../browser/BrowserTab'
import { ConceptEditor } from '../editor/ConceptEditor'
import { discard, guard, useDrafts } from '../editor/drafts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, Globe, FileText, Link2, MessageSquare, Scale, StickyNote, BookMarked, Loader2, X, type LucideIcon } from 'lucide-react'
import { Workspace, useWorkspaceRef, type TabNode } from 'react-resizable-panels'
import { useTranslation } from 'react-i18next'
import { ChatView } from '../chat/ChatView'
import { RichText } from '../chat/RichText'
import { Modal } from '../ui/Modal'
import { moveInMenu } from '../ui/menu'
import { NoSession } from '../chat/NoSession'
import { ClaimEditor } from '../claims/ClaimEditor'
import { LedgerView } from '../source/LedgerView'
import { LinksView } from '../source/LinksView'
import { parseLinksTabId, parseSourceTabId } from '../source/tab'
import { SourceView } from '../source/SourceView'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { leaves, restoreLayout, tabTitle, type Kind } from '../dock/layout'

const KIND_ICON: Record<Kind, LucideIcon> = { chat: MessageSquare, index: BookOpen, concept: StickyNote, browser: Globe, source: FileText, links: Link2, ledger: BookMarked, claim: Scale }

function Session({ id, onClose }: { id: string; onClose: () => void }) {
  const session = useLearning((s) => s.sessions[id])
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (session) return
    let live = true
    void useLearning
      .getState()
      .hydrate(id)
      .then(() => live && !useLearning.getState().sessions[id] && setFailed(true))
    return () => {
      live = false
    }
  }, [id, session, attempt])
  if (session) return <ChatView key={session.id} session={session} />
  if (!failed)
    return (
      <div className="h-full grid place-items-center text-fg-3 text-meta" role="status">
        <span className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('desk.loading')}
        </span>
      </div>
    )
  return (
    <div className="h-full grid place-items-center p-6 text-center" role="alert">
      <div>
        <p className="m-0 text-danger">{t('desk.sessionLoadFailed')}</p>
        <div className="flex gap-2 justify-center mt-3">
          <button className="l-btn px-3" onClick={() => (setFailed(false), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
          <button className="l-btn l-btn-subtle px-3" onClick={onClose}>
            {t('desk.close')}
          </button>
        </div>
      </div>
    </div>
  )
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
  // A mouse wheel over the tab bar scrolls it sideways (the bar itself shows no scroll bar).
  const wheel = useCallback((e: React.WheelEvent) => {
    const bar = (e.target as HTMLElement).closest<HTMLElement>('.tab-scroll')
    if (!bar || bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    bar.scrollLeft += e.deltaY
  }, [])
  const select = useCallback((tab: TabNode<Kind>) => {
    if (useLearning.getState().active?.id !== tab.id) useLearning.setState({ active: tab })
    if (tab.data === 'chat' && useLearning.getState().lastChat !== tab.id) useLearning.setState({ lastChat: tab.id })
    if (tab.data === 'chat') focus(tab.id)
  }, [])
  const host = useRef<HTMLDivElement>(null)
  const activeId = useLearning(s => s.active?.id)
  useEffect(() => {
    const dock = ref.current
    if (!dock) return
    const groups = leaves(dock.getModel().root)
    const group = groups.find(g => g.id === dock.getActiveTabsetId()) ?? groups[0]
    const selected = group?.tabs.find(tab => tab.id === group.selectedId) ?? group?.tabs[0]
    const chat = groups.flatMap(g => g.tabs).find(tab => tab.data === 'chat')
    if (chat) useLearning.setState({ lastChat: chat.id })
    if (selected) select(selected)
  }, [ref, select])
  useEffect(() => {
    const el = host.current
    if (!el) return
    let frame = 0
    const bound = new Set<HTMLElement>()
    const update = () => {
      frame = 0
      el.querySelectorAll<HTMLElement>('.tab-scroll').forEach(bar => {
        bar.toggleAttribute('data-overflow-start', bar.scrollLeft > 0)
        bar.toggleAttribute('data-overflow-end', bar.scrollWidth > bar.scrollLeft + bar.clientWidth + 1)
      })
    }
    const schedule = () => { frame ||= requestAnimationFrame(update) }
    // Only the tab bars scroll, so only they are listened to; the page body (streaming text, long scrolls) never reaches here.
    const bind = () => {
      const bars = new Set(el.querySelectorAll<HTMLElement>('.tab-scroll'))
      for (const bar of bound) if (!bars.has(bar)) { bar.removeEventListener('scroll', schedule); bound.delete(bar) }
      for (const bar of bars) if (!bound.has(bar)) { bar.addEventListener('scroll', schedule, { passive: true }); bound.add(bar) }
    }
    const inBar = (n: Node) => !!(n instanceof Element ? n : n.parentElement)?.closest('.tab-scroll')
    const holdsBar = (n: Node) => n instanceof Element && (n.matches('.tab-scroll') || !!n.querySelector('.tab-scroll'))
    const observer = new MutationObserver(records => {
      if (records.some(m => inBar(m.target) || [...m.addedNodes, ...m.removedNodes].some(holdsBar))) { bind(); schedule() }
    })
    observer.observe(el, { childList: true, subtree: true })
    const size = new ResizeObserver(schedule)
    size.observe(el)
    bind()
    update()
    return () => { size.disconnect(); observer.disconnect(); cancelAnimationFrame(frame); for (const bar of bound) bar.removeEventListener('scroll', schedule) }
  }, [])
  // The observers above live as long as the pane; switching tabs only brings the active tab into view.
  useEffect(() => {
    host.current?.querySelectorAll<HTMLElement>('[data-dock-id]').forEach(button => {
      if (button.dataset.dockId === activeId) button.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
    })
  }, [activeId])
  // Dragging a divider fires the model change on every frame: the layout is saved once it settles, and when the pane goes away.
  const layoutSave = useRef<{ timer: ReturnType<typeof setTimeout>; root: string; model: unknown } | null>(null)
  const flushLayout = useCallback(() => {
    const pending = layoutSave.current
    if (!pending) return
    clearTimeout(pending.timer)
    layoutSave.current = null
    window.sinter.layout(pending.root, pending.model).catch(() => undefined)
  }, [])
  useEffect(() => flushLayout, [flushLayout])
  const focused = useRef<string | null>(null)
  const [closing, setClosing] = useState<string>()
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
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
  // ⇧⌘W closes the window; ⌘W (from the application menu) closes the tab being looked at.
  useEffect(
    () =>
      window.sinter.on('desktop:closeTab', () => {
        const active = useLearning.getState().active
        if (active) requestClose(active)
      }),
    // requestClose only reaches state setters, refs and stores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  // R-DESK-22: a renamed concept, claim or session renames its open tab too.
  useEffect(() => {
    const dock = ref.current
    if (!dock) return
    for (const group of leaves(dock.getModel().root))
      for (const tab of group.tabs) {
        const title = tabTitle(view, tab.data, tab.id, tab.title ?? '')
        if (title !== tab.title) dock.updateTab(tab.id, { title })
      }
  }, [ref, view])
  // A source tab shows the page it has stepped to.
  const retitle = useLearning((s) => s.retitle)
  useEffect(() => {
    if (!retitle) return
    useLearning.setState({ retitle: null })
    ref.current?.updateTab(retitle.id, { title: retitle.title })
  }, [ref, retitle])
  // R-DESK-15: what was deleted has no tab left, whatever unsaved text it had.
  const dropped = useLearning((s) => s.dropped)
  useEffect(() => {
    if (!dropped) return
    useLearning.setState({ dropped: null })
    const dock = ref.current
    const ids = dock ? leaves(dock.getModel().root).flatMap((l) => l.tabs.map((tab) => tab.id)) : []
    for (const id of ids) {
      if (id === dropped.id || (dropped.file && (parseSourceTabId(id)?.source === dropped.file || parseLinksTabId(id) === dropped.file))) {
        discard([id])
        closeTab(id)
      }
    }
    if (dropped.id) discard([dropped.id])
    // closeTab only reaches a ref and a ref-guarded flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped])
  const isBusy = (id: string) => !!useLearning.getState().sessions[id]?.busy
  /** R-DESK-08: a chat tab asks before closing only while its reply is still being written; a saved, idle one just closes. */
  function requestClose(tab: { id: string; data?: Kind }) {
    if (tab.data === 'chat') {
      if (isBusy(tab.id)) setClosing(tab.id)
      else closeTab(tab.id)
    } else
      void guard([tab.id]).then((ok) => {
        if (ok) closeTab(tab.id)
      })
  }
  /** Close several tabs the way a click on × would: unsaved text asks first, a chat still answering stays open. */
  async function closeMany(ids: string[]) {
    const dock = ref.current
    if (!dock) return
    const tabs = leaves(dock.getModel().root).flatMap((l) => l.tabs)
    const closable = ids.filter((id) => {
      const tab = tabs.find((x) => x.id === id)
      return !!tab && !(tab.data === 'chat' && isBusy(id))
    })
    // Every tab with unsaved text is asked about in one go, not one question after another.
    const dirtyIds = closable.filter((id) => dirty[id])
    if (dirtyIds.length && !(await guard(dirtyIds))) return
    // A conversation still writing its reply stays open; the person is told, once.
    if (closable.length < ids.length) toast({ tone: 'warn', title: t('desk.tab_busyKept', { count: ids.length - closable.length }) })
    for (const id of closable) closeTab(id)
  }
  function allTabIds(except?: string) {
    const dock = ref.current
    return dock ? leaves(dock.getModel().root).filter(l => !except || l.tabs.some(tab => tab.id === except)).flatMap((l) => l.tabs.map((x) => x.id)).filter((id) => id !== except) : []
  }
  const menuEl = useRef<HTMLDivElement>(null)
  const menuFrom = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!menu) return
    // Only the first opening records where the focus came from: a second right-click finds it inside the menu already.
    if (!menuEl.current?.contains(document.activeElement)) menuFrom.current = document.activeElement as HTMLElement | null
    menuEl.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus()

  }, [menu])
  useEffect(() => {
    if (!menu) return
    // Escape hands focus back; a click elsewhere keeps the focus where that click put it.
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape' || e.isComposing) return
        // The menu takes the key: the dialog or panel behind it stays open.
        e.stopPropagation()
        menuFrom.current?.focus()
      }
      setMenu(null)
    }
    const leave = () => setMenu(null)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', away)
    window.addEventListener('blur', leave)
    window.addEventListener('resize', leave)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', away)
      window.removeEventListener('blur', leave)
      window.removeEventListener('resize', leave)
    }
  }, [menu])
  // Keep the menu inside the window by its real size.
  useLayoutEffect(() => {
    const el = menuEl.current
    if (!menu || !el) return
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - el.offsetWidth - 4))}px`
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - el.offsetHeight - 4))}px`
  }, [menu])
  function closeTab(id: string) {
    // A conversation that is closed is no longer where "add to chat" goes.
    if (useLearning.getState().lastChat === id) useLearning.setState({ lastChat: null })
    // A web tab that was closed before it ever opened leaves no address waiting.
    forgetPending(id)
    approved.current = id
    ref.current?.closeTab(id)
    approved.current = null
  }
  function body(tab: TabNode<Kind>) {
    if (tab.data === 'chat') return <Session id={tab.id} onClose={() => requestClose(tab)} />
    if (tab.data === 'concept') return <ConceptEditor id={tab.id} />
    if (tab.data === 'index')
      return (
        <div className="h-full p-4 overflow-auto select-text text-body leading-[1.7] text-fg-body" data-testid="index-view">
          <div className="max-w-3xl mx-auto">
            <RichText text={view.indexText ?? ''} />
          </div>
        </div>
      )
    if (tab.data === 'ledger') return <LedgerView />
    if (tab.data === 'claim') return <ClaimEditor id={tab.id} />
    if (tab.data === 'links') {
      const file = parseLinksTabId(tab.id)
      return file ? <LinksView key={file} file={file} /> : null
    }
    if (tab.data === 'source') return <SourceView id={tab.id} />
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
  /** Any click or focus inside a tab makes it the active one, whatever it shows, so ⌘W closes the tab being looked at. */
  function content(tab: TabNode<Kind>) {
    return (
      <div className="h-full" onPointerDownCapture={() => select(tab)} onFocusCapture={() => select(tab)}>
        {body(tab)}
      </div>
    )
  }
  return (
    <div ref={host} className="h-full" onWheel={wheel}>
      <Workspace<Kind>
        workspaceRef={ref}
        defaultModel={initial}
        className="h-full w-full bg-canvas"
        disableDragBetweenApps
        tabsetMinWidth="260px"
        tabsetMinHeight="200px"
        hiddenTabBehavior="keep-mounted"
        classNames={{
          split: 'gap-px bg-[var(--border-strong)]',
          tabset: 'h-full flex flex-col min-h-0 overflow-hidden bg-canvas',
          tabList: 'flex overflow-x-auto tab-scroll',
          tabPanels: 'flex-1 min-h-0',
          header: (_tabset, state) => `bg-sidebar border-b border-line ${state.isActive ? 'shadow-[inset_0_2px_0_var(--accent)]' : ''}`,
          tab: 'flex shrink-0 items-center gap-2 px-3 h-9 text-ui aria-selected:bg-canvas aria-selected:text-accent-soft',
          dropIndicator: 'bg-accent/20 border border-accent',
          tabContent: 'h-full overflow-hidden'
        }}
        onBeforeModelChange={({ removedTabs, reason }) => {
          if (reason !== 'close') return
          const tab = removedTabs.find((t) => t.id !== approved.current && (t.data === 'chat' ? isBusy(t.id) : dirty[t.id]))
          if (!tab) return
          requestClose(tab)
          return false
        }}
        renderTab={(tab, props) => {
          const Icon = KIND_ICON[tab.data ?? 'chat'] ?? MessageSquare
          const title = tab.data === 'index' ? t('left.index') : tab.title
          return (
            <div
              {...props}
              data-dock-id={tab.id}
              className={`${props.className ?? ''} reveal-host`}
              onAuxClick={(e) => {
                if (e.button !== 1) return
                e.preventDefault()
                requestClose(tab)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, id: tab.id })
              }}
            >
              <Icon className="w-3.5 h-3.5 shrink-0 text-fg-3" aria-hidden />
              <span className="truncate max-w-44" title={title}>
                {title}
              </span>
              {dirty[tab.id] ? (
                <>
                  <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-exploring shrink-0" />
                  <span className="sr-only">{t('desk.unsaved')}</span>
                </>
              ) : null}
              <button
                aria-label={t('desk.close') + ' ' + title}
                className="l-btn reveal !px-0.5 !h-4 text-fg-3"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  requestClose(tab)
                }}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )
        }}
        renderEmptyTabset={() => <NoSession onOpenQueue={onOpenQueue} />}
        renderTabContent={content}
        onModelChanged={(model, meta) => {
          if (layoutSave.current) clearTimeout(layoutSave.current.timer)
          layoutSave.current = { timer: setTimeout(flushLayout, 250), root: view.root, model }
          if (meta.reason !== 'select' && meta.reason !== 'close') return
          const groups = leaves(model.root)
          const group = groups.find((g) => g.id === ref.current?.getActiveTabsetId()) ?? groups[0]
          const selected = group?.tabs.find((tab) => tab.id === group.selectedId)
          if (selected) select(selected)
          else useLearning.setState({ active: null })
          if (!groups.some((g) => g.tabs.some((tab) => tab.id === focused.current))) focus(null)
        }}
      />
      {menu && (
        <div
          ref={menuEl}
          role="menu"
          onKeyDown={(e) => {
            // Tab would walk out of a menu drawn over the tabs, behind it: the menu closes and the focus returns to where it came from.
            if (e.key === 'Tab') {
              e.preventDefault()
              menuFrom.current?.focus()
              return setMenu(null)
            }
            moveInMenu(e, menuEl.current)
          }}
          className="fixed z-50 min-w-40 p-1 rounded-lg soft-modal border border-line" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          {[
            { key: 'close', run: () => requestClose({ id: menu.id, data: leaves(ref.current!.getModel().root).flatMap((l) => l.tabs).find((x) => x.id === menu.id)?.data }) },
            { key: 'closeOthers', run: () => void closeMany(allTabIds(menu.id)) },
            { key: 'closeAll', run: () => void closeMany(allTabIds()) }
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.key === 'closeOthers' && !allTabIds(menu.id).length}
              className="l-row w-full text-left text-ui disabled:opacity-45"
              onClick={() => {
                setMenu(null)
                item.run()
              }}
            >
              {t(`desk.tab_${item.key}`)}
            </button>
          ))}
        </div>
      )}
      {closing && (
        <Modal
          title={t('desk.closeBusyTitle')}
          width="w-[420px]"
          onClose={() => setClosing(undefined)}
          onConfirm={() => {
            closeTab(closing)
            setClosing(undefined)
          }}
        >
          <p className="m-0 text-fg-body">{t('desk.closeBusy')}</p>
          <div className="flex gap-2 mt-4 justify-end">
            <button className="l-btn l-btn-subtle px-3" onClick={() => setClosing(undefined)}>
              {t('desk.cancel')}
            </button>
            <button className="l-btn l-btn-primary px-3" autoFocus onClick={() => (closeTab(closing), setClosing(undefined))}>
              {t('desk.close')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

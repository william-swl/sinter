import { ReactFlow, Background, Controls, MarkerType, MiniMap, useNodesState, type Node, type ReactFlowInstance } from '@xyflow/react'
import { Lock, Plus, RefreshCw, Search } from 'lucide-react'
import { FilterPill } from '../ui/Switch'
import '@xyflow/react/dist/style.css'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lamp } from '../claims/Lamp'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'
import { commit, guard } from '../editor/drafts'
import { toast } from '../store/toasts'
import { autoLayout, dropTarget } from './layout'
import { CONCEPT_STATUSES, type ConceptStatus } from '../../shared/schema'
import type { WorkspaceView } from '../../shared/workspace'

/** Two lines: the title on top, then a compact badge row, in a card of bounded width. */
function NodeLabel({ title, badges }: { title: string; badges: ReactNode }) {
  return (
    <div className="max-w-[200px] text-left leading-tight">
      <div className="font-medium truncate" title={title}>
        {title}
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 text-2xs text-fg-2">{badges}</div>
    </div>
  )
}

const LIGHT: Record<string, string> = { green: 'bg-mastered', yellow: 'bg-exploring', red: 'bg-danger', pending: 'bg-blind' }

/** How faded a node is under the search word and the status highlight. */
function opacityOf(view: WorkspaceView, needle: string, focusStatus: ConceptStatus | 'all', id: string): number {
  const concept = view.concepts.find((n) => n.id === id)
  if (concept) return (needle && !concept.title.toLowerCase().includes(needle)) || (focusStatus !== 'all' && concept.status !== focusStatus) ? 0.3 : 1
  const claim = view.claims.find((c) => c.id === id)
  if (!claim) return 1
  return (needle && !claim.title.toLowerCase().includes(needle)) || (focusStatus !== 'all' && !(claim.related_concepts ?? []).some((cid) => view.concepts.find((n) => n.id === cid)?.status === focusStatus)) ? 0.3 : 1
}

export function GraphView() {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [selected, select] = useState('')
  const [title, setTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [removing, remove] = useState(false)
  const [updating, setUpdating] = useState(false)
  const dragTarget = useRef<string | null>(null)
  const [minimap, setMinimap] = useState(false)
  // R-GRAPH-04: a compact "new concept" button instead of a permanent input, a search over the nodes and two layers to thin the map.
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [showClaims, setShowClaims] = useState(true)
  const [focusStatus, setFocusStatus] = useState<ConceptStatus | 'all'>('all')
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null)
  // R-FW-06: the nodes a framework update picked as where to start are the ones with an open starter question.
  const queue = useLearning((s) => s.queue)
  const entryIds = useMemo(() => new Set(queue.filter((q) => q.source === 'kickoff' && q.status !== 'resolved' && q.parent_concept_id).map((q) => q.parent_concept_id!)), [queue])
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const liveAt = useRef<Record<string, { x: number; y: number }>>({})
  const needle = search.trim().toLowerCase()
  // Which of the matches Enter has brought into view; Enter goes forward, Shift+Enter back, and the count is shown.
  const [hitAt, setHitAt] = useState(0)
  const touched = useRef(false)
  // Whether Enter / the arrows have gone to a match yet: until then the count is the total, not "1 of N".
  const [jumped, setJumped] = useState(false)
  const hits = needle ? [...view.concepts.filter((c) => focusStatus === 'all' || c.status === focusStatus).map((c) => ({ id: c.id, title: c.title })), ...(showClaims ? view.claims.filter((c) => focusStatus === 'all' || (c.related_concepts ?? []).some((id) => view.concepts.find((n) => n.id === id)?.status === focusStatus)).map((c) => ({ id: c.id, title: c.title })) : [])].filter((x) => x.title.toLowerCase().includes(needle)) : []
  const ancestorsOf = (id: string): string[] => {
    const out: string[] = []
    for (let at = view.concepts.find((n) => n.id === id)?.parent_id; at && at !== 'root' && !out.includes(at); at = view.concepts.find((n) => n.id === at)?.parent_id) out.push(at)
    return out
  }
  // R-GRAPH-03: while a concept is dragged over another, say what letting go would do.
  const [hint, setHint] = useState<{ node: string; target: string } | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const graph = view.graph
  const c = view.concepts.find((n) => n.id === selected)
  const cl = view.claims.find((n) => n.id === selected)
  const related = view.claims.filter((k) => (k.related_concepts ?? []).includes(selected))
  const refs = useLearning((s) => s.queue.filter((q) => q.parent_concept_id === selected).length)
  const children = view.concepts.filter((n) => n.parent_id === selected).length
  // R-GRAPH-03: a concept is hidden when any ancestor is folded, however the list happens to be ordered.
  const hiddenIds = useMemo(() => {
    const parentOf = new Map(view.concepts.map((c) => [c.id, c.parent_id]))
    const out = new Set<string>()
    for (const n of view.concepts) {
      const seen = new Set<string>()
      for (let at = parentOf.get(n.id); at && !seen.has(at); at = parentOf.get(at)) {
        if (graph?.nodes[at]?.collapsed) {
          out.add(n.id)
          break
        }
        seen.add(at)
      }
    }
    return out
  }, [view.concepts, graph])
  // How many concepts each folded one is hiding, for its badge.
  const hiddenUnder = useMemo(() => {
    const parentOf = new Map(view.concepts.map((c) => [c.id, c.parent_id]))
    const count = new Map<string, number>()
    for (const n of view.concepts) {
      if (!hiddenIds.has(n.id)) continue
      const seen = new Set<string>()
      for (let at = parentOf.get(n.id); at && !seen.has(at); at = parentOf.get(at)) {
        if (graph?.nodes[at]?.collapsed && !hiddenIds.has(at)) count.set(at, (count.get(at) ?? 0) + 1)
        seen.add(at)
      }
    }
    return count
  }, [view.concepts, graph, hiddenIds])
  useEffect(() => {
    liveAt.current = Object.fromEntries(nodes.map((n) => [n.id, n.position]))
  }, [nodes])
  useEffect(() => {
    const claimNodes: Node[] = view.claims.map((c, i) => {
      const point = graph?.nodes[c.id]
      return {
        id: c.id,
        data: {
          label: (
            <NodeLabel
              title={c.title}
              badges={
                <>
                  <span>{t(`claims.status.${c.status}`)}</span>
                  <span className={`inline-block w-2 h-2 rounded-full ${LIGHT[c.evidence_light] ?? 'bg-blind'}`} title={`${t('claims.evidence')}: ${t(`claims.light.${c.evidence_light}`)}`} />
                  {c.impact_alert && (
                    <span className="text-danger" title={t('claims.impact')}>
                      ⚠
                    </span>
                  )}
                </>
              }
            />
          )
        },
        hidden: !showClaims,
        position: point ? { x: point.x, y: point.y } : { x: 360, y: i * 85 + 10 },
        style: {
          background: 'var(--bg-surface)',
          color: 'var(--text-primary)',
          border: '1.5px dashed ' + (c.id === selected ? 'var(--accent)' : 'var(--border-strong)'),
          borderRadius: 4,
          opacity: opacityOf(view, needle, focusStatus, c.id)
        }
      }
    })
    setNodes([
      ...view.concepts.map((n, i) => {
        const point = graph?.nodes[n.id]
        const folded = hiddenUnder.get(n.id)
        return {
          id: n.id,
          hidden: hiddenIds.has(n.id),
          data: {
            label: (
              <NodeLabel
                title={n.title}
                badges={
                  <>
                    <span>{t('desk.' + n.status)}</span>
                    {n.role && n.role !== 'concept' && <span>{t('desk.role_' + n.role)}</span>}
                    {n.coverage === 'partial' && <span className="rounded border border-exploring/50 px-1 text-exploring">{t('desk.cov_partial')}</span>}
                    {n.coverage === 'uncovered' && <span className="rounded border border-dashed border-line-strong px-1">{t('desk.cov_uncovered')}</span>}
                    {entryIds.has(n.id) && <span className="rounded bg-accent px-1 text-on-accent">{t('desk.entryTag')}</span>}
                    {n.locked && <Lock className="h-3 w-3" aria-label={t('desk.lockedTag')} />}
                    {folded ? (
                      <button
                        type="button"
                        className="nodrag px-1 rounded bg-ink/10 text-fg hover:bg-ink/20"
                        data-testid="fold-badge"
                        title={t('desk.expandHidden', { count: folded })}
                        aria-label={t('desk.expandHidden', { count: folded })}
                        onClick={(e) => {
                          e.stopPropagation()
                          // The node's live place on the canvas (it may have been dragged since the last save).
                          position(n.id, liveAt.current[n.id] ?? point ?? { x: n.depth * 40 + 10, y: i * 85 + 10 }, false)
                        }}
                      >
                        +{folded}
                      </button>
                    ) : null}
                  </>
                }
              />
            )
          },
          position: point ? { x: point.x, y: point.y } : { x: n.depth * 40 + 10, y: i * 85 + 10 },
          style: {
            background: 'var(--bg-surface)',
            color: 'var(--text-primary)',
            border: (n.coverage === 'uncovered' ? '1px dashed ' : '1px solid ') + (n.id === selected || entryIds.has(n.id) ? 'var(--accent)' : 'var(--border-strong)'),
            fontWeight: n.role === 'pillar' ? 600 : undefined,
            boxShadow: entryIds.has(n.id) ? '0 0 0 3px var(--bg-selected)' : undefined,
            opacity: opacityOf(view, needle, focusStatus, n.id)
          }
        }
      }),
      ...claimNodes
    ])
    // `position` only reads the graph and workspace already listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, graph, setNodes, selected, t, hiddenIds, hiddenUnder, showClaims, entryIds])
  // Typing a search word or choosing a status only changes how faded the nodes are: the nodes themselves (their size on screen, their place) are kept.
  useEffect(() => {
    setNodes((prev) => prev.map((n) => ({ ...n, style: { ...n.style, opacity: opacityOf(view, needle, focusStatus, n.id) } })))
  }, [needle, focusStatus, view, setNodes])
  /** R-GRAPH-03: whether the change was really saved (it reports its own failure; the caller must not announce a success then). */
  async function edit(id: string, patch: { parent_id?: string; status?: ConceptStatus; locked?: boolean }): Promise<boolean> {
    try {
      if (!(await guard([id]))) return false
      const note = await window.sinter.note(view.root, id)
      return await commit(view.root, { kind: 'edit', note: { ...note, ...patch } })
    } catch {
      toast({ tone: 'warn', title: t('desk.fail') })
      return false
    }
  }
  // Not a drop target: the dragged concept's own parent (dropping there changes nothing) and everything below it (that would be a loop).
  function skipFor(id: string): Set<string> {
    const skip = new Set<string>()
    const parent = view.concepts.find((n) => n.id === id)?.parent_id
    if (parent) skip.add(parent)
    const grow = (of: string) =>
      view.concepts
        .filter((n) => n.parent_id === of && !skip.has(n.id))
        .forEach((n) => {
          skip.add(n.id)
          grow(n.id)
        })
    grow(id)
    return skip
  }
  function position(id: string, point: { x: number; y: number }, collapsed = graph?.nodes[id]?.collapsed) {
    // The latest saved graph, not the one this render saw: a drag or a move may have saved since.
    const latest = useWorkspace.getState().view
    if (latest?.root === view.root && latest.graph) void commit(view.root, { kind: 'graph', graph: { ...latest.graph, nodes: { ...latest.graph.nodes, [id]: { ...point, collapsed } } } })
  }
  // R-GRAPH-03: lay the whole map out again; only positions change.
  // The one pending "bring into view" move: a newer one replaces it, and leaving the view cancels it.
  const fitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(fitTimer.current), [])
  const fitLater = (ms: number, job: () => void) => {
    clearTimeout(fitTimer.current)
    fitTimer.current = setTimeout(job, ms)
  }
  async function tidy() {
    if (!graph) return
    const folded = new Set(Object.entries(graph.nodes).filter(([, p]) => p.collapsed).map(([id]) => id))
    const placed = autoLayout(view.concepts, view.claims, folded)
    // What is out of sight behind a fold keeps its place; everything else is laid out again.
    const nodes = { ...graph.nodes, ...Object.fromEntries(Object.entries(placed).map(([id, p]) => [id, { ...p, collapsed: graph.nodes[id]?.collapsed }])) }
    const before = graph
    if (!(await commit(view.root, { kind: 'graph', graph: { ...graph, nodes } }))) return
    // Another workspace was opened while this was saved: its map is not this answer's to move, or to offer an undo for.
    if (useWorkspace.getState().view?.root !== view.root) return
    // The map is brought into view once the nodes have moved.
    fitLater(250, () => void flow?.fitView({ duration: 300, padding: 0.15 }))
    // Tidying moves every node, so it can be taken back in one step.
    // Only what tidy itself placed (the layout just committed, not whatever the store holds by now) is taken back: a node dragged since stays where it was put.
    const undo = () => {
      if (useWorkspace.getState().view?.root !== view.root) return
      const current = useWorkspace.getState().view?.graph
      if (!current) return
      const back = { ...current.nodes }
      for (const id of Object.keys(placed)) {
        const now = current.nodes[id]
        if (now?.x !== nodes[id]?.x || now?.y !== nodes[id]?.y) continue
        if (before.nodes[id]) back[id] = before.nodes[id]
        else delete back[id]
      }
      void commit(view.root, { kind: 'graph', graph: { ...current, nodes: back } })
    }
    toast({ tone: 'success', title: t('desk.tidied'), action: { label: t('desk.undoTidy'), run: undo } })
  }
  const at = Math.min(hitAt, hits.length - 1)
  function step(back: boolean) {
    if (!hits.length) return
    const next = (at + (back ? hits.length - 1 : 1)) % hits.length
    const target = hits[!touched.current ? (back ? hits.length - 1 : 0) : next]!
    select(target.id)
    remove(false)
    touched.current = true
    setJumped(true)
    setHitAt(hits.indexOf(target))
    // A match inside a folded branch opens the branch first.
    // The map as it is now, not as this render drew it: a node moved since is not put back.
    const latest = useWorkspace.getState().view?.graph
    const folds = Object.entries(latest?.nodes ?? {}).filter(([id, p]) => p.collapsed && ancestorsOf(target.id).includes(id))
    if (folds.length && latest) void commit(view.root, { kind: 'graph', graph: { ...latest, nodes: { ...latest.nodes, ...Object.fromEntries(folds.map(([id, p]) => [id, { ...p, collapsed: false }])) } } })
    fitLater(folds.length ? 250 : 0, () => void flow?.fitView({ nodes: [{ id: target.id }], duration: 300, maxZoom: 1.2 }))
  }
  /** R-FW-08: updates the framework again; only the workspace it started in hears about the result. */
  async function refreshFramework() {
    if (refreshing) return
    const root = view.root
    setRefreshing(true)
    try {
      const result = await window.sinter.framework.refresh()
      if (!mounted.current || useWorkspace.getState().view?.root !== root) return
      toast(result === 'done' ? { tone: 'success', title: t('desk.frameworkDone') } : { tone: 'warn', title: t(result === 'no_source' ? 'desk.frameworkNoSource' : 'desk.frameworkFailed') })
    } catch {
      if (mounted.current && useWorkspace.getState().view?.root === root) toast({ tone: 'warn', title: t('desk.frameworkFailed') })
    } finally {
      if (mounted.current) setRefreshing(false)
    }
  }
  async function busy(job: Promise<unknown>) {
    setUpdating(true)
    try {
      await job
    } finally {
      setUpdating(false)
    }
  }
  async function move(id: string, parent: string) {
    const dragged = view.concepts.find((n) => n.id === id)
    const into = view.concepts.find((n) => n.id === parent)
    const before = dragged?.parent_id ?? 'root'
    // What undo must put back besides the parent: the fold state of the new parent (a move opens it) and the dragged node's own place.
    const wasParent = graph?.nodes[parent]
    const wasDragged = graph?.nodes[id]
    // R-GRAPH-03: only a move that was saved is announced; a refused one has already said so.
    if (!(await edit(id, { parent_id: parent }))) return
    if (useWorkspace.getState().view?.root !== view.root) return
    // Read from the store now: the node may have been dragged while the move was being saved.
    const point = useWorkspace.getState().view?.graph?.nodes[parent]
    // Where the moved node sits once the move is done: if it is somewhere else when undo is pressed, it was dragged again since, and stays there.
    const placed = useWorkspace.getState().view?.graph?.nodes[id]
    if (point?.collapsed) position(parent, point, false)
    // R-GRAPH-03: a move is never final the moment it is made.
    toast({
      tone: 'success',
      title: t('desk.moved', { a: dragged?.title ?? id, b: into?.title ?? parent }),
      action: {
        label: t('desk.undoMove'),
        run: () =>
          void edit(id, { parent_id: before }).then(async (ok) => {
            if (useWorkspace.getState().view?.root !== view.root) return
            const current = useWorkspace.getState().view?.graph
            if (!ok || !current) return
            const nodes = { ...current.nodes }
            for (const [key, was] of [[parent, wasParent], [id, wasDragged]] as const) {
              if (key === id && (current.nodes[id]?.x !== placed?.x || current.nodes[id]?.y !== placed?.y)) continue
              // The move opened a folded parent; if it was folded or opened by hand since, that choice stays.
              if (key === parent && current.nodes[parent]?.collapsed !== (wasParent?.collapsed ? false : wasParent?.collapsed)) continue
              if (was) nodes[key] = was
              else delete nodes[key]
            }
            await commit(view.root, { kind: 'graph', graph: { ...current, nodes } })
          })
      }
    })
  }
  return (
    <div className="h-full flex flex-col text-ui">
      <div className="flex items-center gap-2 p-2">
        <button type="button" className="l-btn px-2 gap-1 shrink-0" aria-expanded={creating} onClick={() => setCreating((v) => !v)}>
          <Plus className="w-3.5 h-3.5" />
          {t('desk.newConcept')}
        </button>
        <label className="relative flex flex-1 min-w-0 items-center gap-2">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-fg-3" aria-hidden />
          <input
            className="l-input !mt-0 !pl-7 min-w-0 flex-1"
            aria-label={t('desk.searchNodes')}
            placeholder={t('desk.searchNodes')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setHitAt(0)
              touched.current = false
              setJumped(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && search) {
                e.stopPropagation()
                setSearch('')
                touched.current = false
                setJumped(false)
                return setHitAt(0)
              }
              if (e.key !== 'Enter' || !hits.length) return
              e.preventDefault()
              step(e.shiftKey)
            }}
          />
          {needle && (
            <span className="shrink-0 text-2xs text-fg-3" data-testid="search-count">
              {hits.length ? (jumped ? `${at + 1}/${hits.length}` : String(hits.length)) : t('desk.noResults')}
            </span>
          )}
        </label>
        {needle && <div className="flex">
          <button className="l-btn l-btn-sm" aria-label={t('prevMatch')} disabled={!hits.length} onClick={() => step(true)}>↑</button>
          <button className="l-btn l-btn-sm" aria-label={t('nextMatch')} disabled={!hits.length} onClick={() => step(false)}>↓</button>
          <button className="l-btn l-btn-sm" aria-label={t('left.clearFilter')} onClick={() => { setSearch(''); setHitAt(0); touched.current = false; setJumped(false) }}>×</button>
        </div>}
      </div>
      {creating && (
        <form
          className="flex gap-2 px-2 pb-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!title.trim() || adding) return
            setAdding(true)
            try {
              if (await commit(view.root, { kind: 'add', title: title.trim(), parent: c?.id ?? 'root' })) {
                setTitle('')
                setCreating(false)
              }
            } finally {
              setAdding(false)
            }
          }}
        >
          <input
            autoFocus
            className="l-input !mt-0 min-w-0 flex-1"
            required
            placeholder={c ? t('desk.newUnder', { title: c.title }) : t('desk.newRoot')}
            aria-label={c ? t('desk.newUnder', { title: c.title }) : t('desk.newRoot')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setCreating(false))}
          />
          {c && (
            <button type="button" className="l-btn l-btn-subtle px-2" title={t('desk.clearParent')} aria-label={t('desk.clearParent')} onClick={() => select('')}>
              ✕
            </button>
          )}
          <button className="l-btn" disabled={adding || !title.trim()} aria-busy={adding}>
            {t('desk.add')}
          </button>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1 text-meta">
        <button className="l-btn l-btn-subtle px-2" onClick={() => void tidy()}>
          {t('desk.autoLayout')}
        </button>
        <button className="l-btn l-btn-subtle px-2 gap-1" disabled={refreshing} aria-busy={refreshing} onClick={() => void refreshFramework()}>
          <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
          {t(refreshing ? 'desk.refreshingFramework' : 'desk.refreshFramework')}
        </button>
        <button className="l-btn l-btn-subtle px-2" aria-pressed={minimap} onClick={() => setMinimap((m) => !m)}>
          {t('desk.minimap')}
        </button>
        <FilterPill pressed={showClaims} onClick={() => setShowClaims((v) => !v)}>
          {t('desk.layerClaims')}
        </FilterPill>
        <select className="l-select !mt-0 !w-auto !h-6 !py-0" aria-label={t('desk.highlightStatus')} value={focusStatus} onChange={(e) => setFocusStatus(e.target.value as ConceptStatus | 'all')}>
          <option value="all">{t('desk.allStatuses')}</option>
          {CONCEPT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {t('desk.' + st)}
            </option>
          ))}
        </select>
        {view.concepts.some((n) => n.prereqs?.some((p) => view.concepts.some((x) => x.id === p))) && <span className="text-fg-3" data-testid="legend-prereq">┄▸ {t('desk.legendPrereq')}</span>}
        {view.concepts.some((n) => n.coverage === 'uncovered') && <span className="text-fg-3" data-testid="legend-gap">▭ {t('desk.legendGap')}</span>}
        {hint && (
          <span className="text-accent-soft truncate" role="status" data-testid="drag-hint">
            {t('desk.moveHint', { a: view.concepts.find((n) => n.id === hint.node)?.title ?? hint.node, b: view.concepts.find((n) => n.id === hint.target)?.title ?? hint.target })}
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0" tabIndex={0} onKeyDown={e => {
        if (e.defaultPrevented || (e.target as HTMLElement).closest('button,input,textarea,select')) return
        if (e.key === 'Escape') { select(''); remove(false) }
        if (e.key === 'Enter' && (cl || c)) useLearning.getState().show({ id: selected, title: (cl ?? c)?.title, data: cl ? 'claim' : 'concept' })
      }}>
        <ReactFlow
          nodes={nodes}
          onInit={setFlow}
          edges={[
            ...view.concepts.filter((n) => n.parent_id && n.parent_id !== 'root').map((n) => ({ id: n.id, source: n.parent_id!, target: n.id, hidden: hiddenIds.has(n.id) || hiddenIds.has(n.parent_id!) })),
            // R-FW-01: a prerequisite is a dashed accent line from what to learn first to what needs it.
            ...view.concepts.flatMap((n) =>
              (n.prereqs ?? [])
                .filter((p) => view.concepts.some((x) => x.id === p))
                .map((p) => ({ id: `pre-${p}-${n.id}`, source: p, target: n.id, hidden: hiddenIds.has(n.id) || hiddenIds.has(p), markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--text-accent)' }, style: { strokeDasharray: '5 4', stroke: 'var(--text-accent)' } }))
            ),
            // A claim whose concept is folded away hangs from the nearest concept still showing (the fold itself), instead of losing its line.
            ...(showClaims ? view.claims : []).flatMap((k) => [...new Set((k.related_concepts ?? []).filter((id) => view.concepts.some((n) => n.id === id)).map((id) => (hiddenIds.has(id) ? ancestorsOf(id).find((a) => !hiddenIds.has(a)) ?? id : id)))].map((id) => ({ id: `${k.id}-${id}`, source: id, target: k.id, hidden: hiddenIds.has(id), style: { strokeDasharray: '4 3' } })))
          ]}
          onNodesChange={onNodesChange}
          nodesConnectable={false}
          deleteKeyCode={null}
          defaultViewport={graph?.viewport}
          onMoveEnd={(e, viewport) => {
            // The newest layout, not the one this render saw: a move that landed meanwhile must not be written back over.
            const now = useWorkspace.getState().view
            const latest = now?.graph
            // Only for the workspace this view belongs to, and only when the view really moved (a click that nudges it by a pixel is not a change worth a write).
            if (!latest || !e || now.root !== view.root) return
            const was = latest.viewport
            if (was && Math.abs(was.x - viewport.x) < 1 && Math.abs(was.y - viewport.y) < 1 && Math.abs(was.zoom - viewport.zoom) < 0.01) return
            void commit(view.root, { kind: 'graph', graph: { ...latest, viewport } })
          }}
          onPaneClick={() => {
            select('')
            remove(false)
          }}
          onNodeClick={(_, n) => {
            select(n.id)
            remove(false)
          }}
          onNodeDoubleClick={(_, n) => {
            const claim = view.claims.find((x) => x.id === n.id)
            if (claim) useLearning.getState().show({ id: claim.id, title: claim.title, data: 'claim' })
            else useLearning.getState().show({ id: n.id, title: view.concepts.find((x) => x.id === n.id)?.title, data: 'concept' })
          }}
          onNodeDrag={(_, node) => {
            if (node.id.startsWith('cl_')) return
            const target = dropTarget(nodes, node, skipFor(node.id))
            // The highlight changes only when the node under the dragged one changes, not on every frame of the drag.
            if ((target?.id ?? null) === dragTarget.current) return
            dragTarget.current = target?.id ?? null
            setHint(target ? { node: node.id, target: target.id } : null)
            setNodes((prev) => prev.map((n) => ({ ...n, className: n.id === target?.id ? 'ring-2 ring-accent' : '' })))
          }}
          onNodeDragStop={async (_, node) => {
            dragTarget.current = null
            setHint(null)
            // Whatever way the drag ends, no node keeps the drop-target ring.
            setNodes((prev) => prev.map((n) => (n.className ? { ...n, className: '' } : n)))
            if (node.id.startsWith('cl_')) return position(node.id, node.position)
            const target = dropTarget(nodes, node, skipFor(node.id))
            if (target) {
              const old = graph?.nodes[node.id] ?? {
                x: 10 + 40 * (view.concepts.find((n) => n.id === node.id)?.depth ?? 0),
                y: 10 + 85 * view.concepts.findIndex((n) => n.id === node.id)
              }
              setNodes((prev) => prev.map((n) => ({ ...n, className: '', position: n.id === node.id ? old : n.position })))
              await move(node.id, target.id)
            } else position(node.id, node.position)
          }}
        >
          <Background />
          <Controls showInteractive={false} position="bottom-left" />
          {minimap && <MiniMap pannable zoomable position="bottom-right" />}
        </ReactFlow>
      </div>
      {cl && (
        <div className="p-3 border-t border-line space-y-2" data-testid="claim-node-panel">
          <b>{cl.title}</b>
          <div className="flex gap-3 flex-wrap items-center text-meta text-fg-2">
            <span>{t(`claims.status.${cl.status}`)}</span>
            <Lamp kind="evidence" value={cl.evidence_light} />
            <Lamp kind="rigor" value={cl.rigor_light} />
            <button className="l-btn text-accent-soft" onClick={() => useLearning.getState().show({ id: cl.id, title: cl.title, data: 'claim' })}>
              {t('claims.list.open')}
            </button>
          </div>
        </div>
      )}
      {c && (
        <div
          className="p-3 border-t border-line space-y-2"
          onKeyDown={(e) => {
            // Esc on the delete question takes it back, and only that.
            if (e.key !== 'Escape' || !removing || e.defaultPrevented) return
            e.preventDefault()
            e.stopPropagation()
            remove(false)
          }}
        >
          <b>{c.title}</b>
          {c.locked && <p className="m-0 text-meta text-fg-2">{t('desk.lockedHint')}</p>}
          {!!c.prereqs?.some((id) => view.concepts.some((x) => x.id === id)) && <p className="m-0 text-meta text-fg-2">{t('desk.prereqOf', { list: c.prereqs.flatMap((id) => view.concepts.find((x) => x.id === id)?.title ?? []).join(', ') })}</p>}
          <p className="m-0 text-meta text-fg-2" data-testid="concept-claim-stats">
            {t('desk.claimStats', { count: related.length, alerts: related.filter((k) => k.impact_alert).length })}
          </p>
          <div className="flex gap-2 flex-wrap">
            <button className="l-btn" onClick={() => useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' })}>
              {t('desk.openConcept')}
            </button>
            <select className="l-select !mt-0 !w-auto" aria-label={t('desk.statusOf', { title: c.title })} value={c.status} disabled={updating} aria-busy={updating} onChange={(e) => void busy(edit(c.id, { status: e.target.value as ConceptStatus }))}>
              {CONCEPT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t('desk.' + s)}
                </option>
              ))}
            </select>
            <select className="l-select !mt-0 !w-auto" aria-label={t('desk.parentOf', { title: c.title })} value={c.parent_id && c.parent_id !== 'root' ? c.parent_id : 'root'} disabled={updating} aria-busy={updating} onChange={(e) => void busy(move(c.id, e.target.value))}>
              <option value="root">{t('desk.topLevel')}</option>
              {view.concepts
                .filter((n) => n.id !== c.id && (!skipFor(c.id).has(n.id) || n.id === c.parent_id))
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {'\u00A0\u00A0'.repeat(n.depth) + n.title}
                  </option>
                ))}
            </select>
            <button className="l-btn" disabled={updating} onClick={() => void busy(edit(c.id, { locked: !c.locked }))}>
              {t(c.locked ? 'desk.unlockNode' : 'desk.lockNode')}
            </button>
            {(children > 0 || graph?.nodes[c.id]?.collapsed) && (
              <button className="l-btn" onClick={() => { const at = nodes.find((n) => n.id === c.id)?.position; if (at) position(c.id, at, !graph?.nodes[c.id]?.collapsed) }}>
                {t(graph?.nodes[c.id]?.collapsed ? 'desk.expand' : 'desk.collapse')}
              </button>
            )}
            <button className="l-btn l-btn-danger" onClick={() => remove(true)}>
              {t('desk.remove')}
            </button>
          </div>
          {removing && (
            <div>
              {t('desk.impact', { children, refs })}
              <p>{t(children || refs ? 'desk.referenced' : 'desk.deleteConfirm')}</p>
              <button className="l-btn l-btn-subtle" autoFocus onClick={() => remove(false)}>
                {t('desk.cancel')}
              </button>{' '}
              {!children && !refs && (
                <button
                  className="l-btn l-btn-danger"
                  disabled={deleting}
                  aria-busy={deleting}
                  onClick={async () => {
                    if (deleting) return
                    setDeleting(true)
                    try {
                      if (await guard([c.id]) && (await commit(view.root, { kind: 'remove', id: c.id, hash: (await window.sinter.note(view.root, c.id)).hash }))) {
                        // The concept is gone: nothing stays selected, and the question is closed.
                        useLearning.getState().dropTabs({ id: c.id })
                        select('')
                        remove(false)
                      }
                    } catch {
                      toast({ tone: 'warn', title: t('desk.deleteFailed') })
                    } finally {
                      setDeleting(false)
                    }
                  }}
                >
                  {t(deleting ? 'desk.removing' : 'desk.remove')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

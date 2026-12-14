import { ReactFlow, Background, Controls, MiniMap, useNodesState, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lamp } from '../claims/Lamp'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'
import { commit, guard } from '../editor/drafts'
import { toast } from '../store/toasts'
import { autoLayout, dropTarget } from './layout'
import { CONCEPT_STATUSES, type ConceptStatus } from '../../shared/schema'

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

export function GraphView() {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [selected, select] = useState('')
  const [title, setTitle] = useState('')
  const [removing, remove] = useState(false)
  const [minimap, setMinimap] = useState(false)
  // R-GRAPH-03: while a concept is dragged over another, say what letting go would do.
  const [hint, setHint] = useState<{ node: string; target: string } | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const graph = view.graph
  const c = view.concepts.find((n) => n.id === selected)
  const cl = view.claims.find((n) => n.id === selected)
  const refs = useLearning((s) => s.queue.filter((q) => q.parent_concept_id === selected).length)
  const children = view.concepts.filter((n) => n.parent_id === selected).length
  useEffect(() => {
    const hidden = new Set<string>()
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
        position: point ? { x: point.x, y: point.y } : { x: 360, y: i * 85 + 10 },
        style: {
          background: 'var(--bg-surface)',
          color: 'var(--text-primary)',
          border: '1.5px dashed ' + (c.id === selected ? 'var(--accent)' : 'var(--border-strong)'),
          borderRadius: 4
        }
      }
    })
    // R-GRAPH-03: a concept is hidden when any ancestor is folded, however the list happens to be ordered.
    const parentOf = new Map(view.concepts.map((c) => [c.id, c.parent_id]))
    const collapsedAbove = (id: string): boolean => {
      const seen = new Set<string>()
      for (let at = parentOf.get(id); at && !seen.has(at); at = parentOf.get(at)) {
        if (graph?.nodes[at]?.collapsed) return true
        seen.add(at)
      }
      return false
    }
    setNodes([
      ...view.concepts.map((n, i) => {
        const point = graph?.nodes[n.id]
        if (collapsedAbove(n.id)) hidden.add(n.id)
        return {
          id: n.id,
          hidden: hidden.has(n.id),
          data: { label: <NodeLabel title={n.title} badges={<span>{t('desk.' + n.status)}</span>} /> },
          position: point ? { x: point.x, y: point.y } : { x: n.depth * 40 + 10, y: i * 85 + 10 },
          style: {
            background: 'var(--bg-surface)',
            color: 'var(--text-primary)',
            border: '1px solid ' + (n.id === selected ? 'var(--accent)' : 'var(--border-strong)')
          }
        }
      }),
      ...claimNodes
    ])
  }, [view, graph, setNodes, selected, t])
  /** R-GRAPH-03: whether the change was really saved (it reports its own failure; the caller must not announce a success then). */
  async function edit(id: string, patch: { parent_id?: string; status?: ConceptStatus }): Promise<boolean> {
    try {
      const note = await window.sinter.note(view.root, id)
      return await commit(view.root, { kind: 'edit', note: { ...note, ...patch } })
    } catch {
      toast({ tone: 'warn', title: t('desk.fail') })
      return false
    }
  }
  function position(id: string, point: { x: number; y: number }, collapsed = graph?.nodes[id]?.collapsed) {
    if (graph) void commit(view.root, { kind: 'graph', graph: { ...graph, nodes: { ...graph.nodes, [id]: { ...point, collapsed } } } })
  }
  // R-GRAPH-03: lay the whole map out again; only positions change.
  async function tidy() {
    if (!graph) return
    const placed = autoLayout(view.concepts, view.claims)
    const nodes = Object.fromEntries(Object.entries(placed).map(([id, p]) => [id, { ...p, collapsed: graph.nodes[id]?.collapsed }]))
    await commit(view.root, { kind: 'graph', graph: { ...graph, nodes } })
  }
  return (
    <div className="h-full flex flex-col text-ui">
      <form
        className="flex gap-2 p-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await commit(view.root, { kind: 'add', title, parent: c?.id ?? 'root' })) setTitle('')
        }}
      >
        <input
          className="l-input !mt-0 min-w-0 flex-1"
          required
          placeholder={c ? t('desk.newUnder', { title: c.title }) : t('desk.newRoot')}
          aria-label={c ? t('desk.newUnder', { title: c.title }) : t('desk.newRoot')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        {c && (
          <button type="button" className="l-btn l-btn-subtle px-2" title={t('desk.clearParent')} aria-label={t('desk.clearParent')} onClick={() => select('')}>
            ✕
          </button>
        )}
        <button className="l-btn">{t('desk.add')}</button>
      </form>
      <div className="flex items-center gap-2 px-2 pb-1 text-meta">
        <button className="l-btn l-btn-subtle px-2" onClick={() => void tidy()}>
          {t('desk.autoLayout')}
        </button>
        <button className="l-btn l-btn-subtle px-2" aria-pressed={minimap} onClick={() => setMinimap((m) => !m)}>
          {t('desk.minimap')}
        </button>
        {hint && (
          <span className="text-accent-soft truncate" role="status" data-testid="drag-hint">
            {t('desk.moveHint', { a: view.concepts.find((n) => n.id === hint.node)?.title ?? hint.node, b: view.concepts.find((n) => n.id === hint.target)?.title ?? hint.target })}
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0">
        <ReactFlow
          nodes={nodes}
          edges={[
            ...view.concepts.filter((n) => n.parent_id && n.parent_id !== 'root').map((n) => ({ id: n.id, source: n.parent_id!, target: n.id })),
            ...view.claims.flatMap((k) => (k.related_concepts ?? []).filter((id) => view.concepts.some((n) => n.id === id)).map((id) => ({ id: `${k.id}-${id}`, source: id, target: k.id, style: { strokeDasharray: '4 3' } })))
          ]}
          onNodesChange={onNodesChange}
          nodesConnectable={false}
          deleteKeyCode={null}
          defaultViewport={graph?.viewport}
          onMoveEnd={(e, viewport) => {
            if (graph && e) void commit(view.root, { kind: 'graph', graph: { ...graph, viewport } })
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
            const target = dropTarget(nodes, node)
            setHint(target ? { node: node.id, target: target.id } : null)
            setNodes((prev) => prev.map((n) => ({ ...n, className: n.id === target?.id ? 'ring-2 ring-accent' : '' })))
          }}
          onNodeDragStop={async (_, node) => {
            setHint(null)
            if (node.id.startsWith('cl_')) return position(node.id, node.position)
            const target = dropTarget(nodes, node)
            if (target) {
              const dragged = view.concepts.find((n) => n.id === node.id)
              const into = view.concepts.find((n) => n.id === target.id)
              const before = dragged?.parent_id ?? 'root'
              const old = graph?.nodes[node.id] ?? {
                x: 10 + 40 * (view.concepts.find((n) => n.id === node.id)?.depth ?? 0),
                y: 10 + 85 * view.concepts.findIndex((n) => n.id === node.id)
              }
              setNodes((prev) => prev.map((n) => ({ ...n, className: '', position: n.id === node.id ? old : n.position })))
              // R-GRAPH-03: only a move that was saved is announced; a refused one has already said so.
              if (!(await edit(node.id, { parent_id: target.id }))) return
              // R-GRAPH-03: a move is never final the moment it is made.
              toast({
                tone: 'success',
                title: t('desk.moved', { a: dragged?.title ?? node.id, b: into?.title ?? target.id }),
                action: { label: t('desk.undoMove'), run: () => void edit(node.id, { parent_id: before }) }
              })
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
        <div className="p-3 border-t border-line space-y-2">
          <b>{c.title}</b>
          <div className="flex gap-2 flex-wrap">
            <select className="l-select !mt-0 !w-auto" value={c.status} onChange={(e) => void edit(c.id, { status: e.target.value as ConceptStatus })}>
              {CONCEPT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t('desk.' + s)}
                </option>
              ))}
            </select>
            <button onClick={() => position(c.id, nodes.find((n) => n.id === c.id)!.position, !graph?.nodes[c.id]?.collapsed)}>
              {t(graph?.nodes[c.id]?.collapsed ? 'desk.expand' : 'desk.collapse')}
            </button>
            <button className="text-danger" onClick={() => remove(true)}>
              {t('desk.remove')}
            </button>
          </div>
          {removing && (
            <div>
              {t('desk.impact', { children, refs })}
              <p>{t(children || refs ? 'desk.referenced' : 'desk.deleteConfirm')}</p>
              <button onClick={() => remove(false)}>{t('desk.cancel')}</button>{' '}
              {!children && !refs && (
                <button
                  className="text-danger"
                  onClick={async () => {
                    if (await guard([c.id]))
                      await commit(view.root, { kind: 'remove', id: c.id, hash: (await window.sinter.note(view.root, c.id)).hash })
                  }}
                >
                  {t('desk.remove')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

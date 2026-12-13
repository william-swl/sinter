import { ReactFlow, Background, useNodesState, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lamp } from '../claims/Lamp'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'
import { commit, guard } from '../editor/drafts'
import { CONCEPT_STATUSES, type ConceptStatus } from '../../shared/schema'

export function GraphView() {
  const view = useWorkspace((s) => s.view)!
  const { t } = useTranslation()
  const [selected, select] = useState('')
  const [title, setTitle] = useState('')
  const [removing, remove] = useState(false)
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
        data: { label: `${c.title} · ${t(`claims.status.${c.status}`)} · ${t('claims.evidence')}: ${t(`claims.light.${c.evidence_light}`)}${c.impact_alert ? ' · ⚠' : ''}` },
        position: point ? { x: point.x, y: point.y } : { x: 360, y: i * 85 + 10 },
        style: {
          background: 'var(--bg-surface)',
          color: 'var(--text-primary)',
          border: '1.5px dashed ' + (c.id === selected ? 'var(--accent)' : 'var(--border-strong)'),
          borderRadius: 4
        }
      }
    })
    setNodes([
      ...view.concepts.map((n, i) => {
        const point = graph?.nodes[n.id]
        if (n.parent_id && (hidden.has(n.parent_id) || graph?.nodes[n.parent_id]?.collapsed)) hidden.add(n.id)
        return {
          id: n.id,
          hidden: hidden.has(n.id),
          data: { label: n.title + ' · ' + t('desk.' + n.status) },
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
  async function edit(id: string, patch: { parent_id?: string; status?: ConceptStatus }) {
    const note = await window.sinter.note(view.root, id)
    await commit(view.root, { kind: 'edit', note: { ...note, ...patch } })
  }
  function position(id: string, point: { x: number; y: number }, collapsed = graph?.nodes[id]?.collapsed) {
    if (graph) void commit(view.root, { kind: 'graph', graph: { ...graph, nodes: { ...graph.nodes, [id]: { ...point, collapsed } } } })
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
          className="min-w-0 flex-1 border border-line rounded px-2"
          required
          placeholder={t('desk.title')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="l-btn">{t('desk.add')}</button>
      </form>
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
          onNodeDrag={(_, node) =>
            !node.id.startsWith('cl_') &&
            setNodes((prev) =>
              prev.map((n) => ({
                ...n,
                className:
                  n.id !== node.id && !n.id.startsWith('cl_') && Math.abs(n.position.x - node.position.x) < 90 && Math.abs(n.position.y - node.position.y) < 38
                    ? 'ring-2 ring-accent'
                    : ''
              }))
            )
          }
          onNodeDragStop={async (_, node) => {
            if (node.id.startsWith('cl_')) return position(node.id, node.position)
            const target = nodes.find(
              (n) => n.id !== node.id && !n.id.startsWith('cl_') && Math.abs(n.position.x - node.position.x) < 90 && Math.abs(n.position.y - node.position.y) < 38
            )
            if (target) {
              const old = graph?.nodes[node.id] ?? {
                x: 10 + 40 * (view.concepts.find((n) => n.id === node.id)?.depth ?? 0),
                y: 10 + 85 * view.concepts.findIndex((n) => n.id === node.id)
              }
              setNodes((prev) => prev.map((n) => ({ ...n, className: '', position: n.id === node.id ? old : n.position })))
              await edit(node.id, { parent_id: target.id })
            } else position(node.id, node.position)
          }}
        >
          <Background />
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
            <select className="bg-surface" value={c.status} onChange={(e) => void edit(c.id, { status: e.target.value as ConceptStatus })}>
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

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { autoLayout, dropTarget } from '../../src/renderer/graph/layout'
import { setLanguage } from '../../src/renderer/i18n'
import { useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import { fake, sampleView } from './fake-sinter'

// React Flow needs a real layout engine; here only what GraphView hands to it matters.
let flowProps: Record<string, (...args: never[]) => unknown> & { nodes?: { id: string; position: { x: number; y: number } }[] } = {}
vi.mock('@xyflow/react', () => ({
  ReactFlow: (props: typeof flowProps & { children?: React.ReactNode }) => {
    flowProps = props
    return <div data-testid="flow">{props.children}</div>
  },
  Background: () => null,
  MarkerType: { ArrowClosed: 'arrowclosed' },
  Controls: () => <div data-testid="flow-controls" />,
  MiniMap: () => <div data-testid="flow-minimap" />,
  useNodesState: (initial: unknown[]) => {
    const [nodes, setNodes] = useState(initial)
    return [nodes, setNodes, () => {}]
  }
}))

const { GraphView } = await import('../../src/renderer/graph/GraphView')

const nodePos = (id: string) => flowProps.nodes!.find((n) => n.id === id)!.position

beforeEach(async () => {
  await setLanguage('en')
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: { c_01: { x: 0, y: 0 }, c_02: { x: 40, y: 85 } }, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'c_01', title: 'Core architecture', status: 'mastered', slug: 'core', file: 'concepts/core.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'kih', file: 'concepts/kih.md', depth: 1, parent_id: 'c_01' },
        { id: 'c_03', title: 'Light chains', status: 'blind_spot', slug: 'light', file: 'concepts/light.md', depth: 0, parent_id: 'root' }
      ]
    })
  })
  vi.mocked(fake().note).mockImplementation(async (_root: string, id: string) => ({ id, title: id, parent_id: 'c_01', status: 'exploring', related_raw: [], body: '', hash: 'h' }))
  vi.mocked(fake().change).mockResolvedValue('ok')
})

it('[R-GRAPH-03] the canvas offers zoom, fit and an optional minimap', () => {
  render(<GraphView />)
  expect(screen.getByTestId('flow-controls')).toBeInTheDocument()
  expect(screen.queryByTestId('flow-minimap')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Minimap' }))
  expect(screen.getByTestId('flow-minimap')).toBeInTheDocument()
})

it('[R-GRAPH-03] the new-concept box says where the concept will go, and the parent can be cleared', () => {
  render(<GraphView />)
  // The input is behind a compact button until asked for.
  expect(screen.queryByLabelText('New top-level concept…')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'New concept' }))
  expect(screen.getByLabelText('New top-level concept…')).toBeInTheDocument()
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_02' }))
  expect(screen.getByLabelText('New concept under “Chain pairing”…')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Create at the top level instead' }))
  expect(screen.getByLabelText('New top-level concept…')).toBeInTheDocument()
})

it('[R-GRAPH-03] dragging over another concept says what letting go would do, and nothing changes until then', () => {
  render(<GraphView />)
  const dragged = { id: 'c_03', position: { x: nodePos('c_02').x + 10, y: nodePos('c_02').y + 5 } }
  act(() => void (flowProps.onNodeDrag as (e: unknown, n: unknown) => void)({}, dragged))
  expect(screen.getByTestId('drag-hint')).toHaveTextContent('Release to move “Light chains” under “Chain pairing”')
  expect(fake().change).not.toHaveBeenCalled()
  act(() => void (flowProps.onNodeDrag as (e: unknown, n: unknown) => void)({}, { id: 'c_03', position: { x: 900, y: 900 } }))
  expect(screen.queryByTestId('drag-hint')).not.toBeInTheDocument()
})

it('[R-GRAPH-03] dropping on a concept moves it with a toast that can undo the move', async () => {
  render(<GraphView />)
  const dragged = { id: 'c_03', position: { x: nodePos('c_02').x + 10, y: nodePos('c_02').y + 5 } }
  await act(async () => void (await (flowProps.onNodeDragStop as (e: unknown, n: unknown) => Promise<void>)({}, dragged)))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ id: 'c_03', parent_id: 'c_02' }) }))
  const toast = useToasts.getState().toasts[0]!
  expect(toast.title).toBe('“Light chains” moved under “Chain pairing”')
  expect(toast.action?.label).toBe('Undo')
  vi.mocked(fake().change).mockClear()
  toast.action!.run()
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ id: 'c_03', parent_id: 'root' }) }))
})

it('[R-GRAPH-03] undoing a move puts the new parent back to folded as it was', async () => {
  const view = useWorkspace.getState().view!
  useWorkspace.setState({ view: { ...view, graph: { ...view.graph!, nodes: { ...view.graph!.nodes, c_02: { x: 40, y: 85, collapsed: true } } } } })
  render(<GraphView />)
  const dragged = { id: 'c_03', position: { x: nodePos('c_02').x + 10, y: nodePos('c_02').y + 5 } }
  await act(async () => void (await (flowProps.onNodeDragStop as (e: unknown, n: unknown) => Promise<void>)({}, dragged)))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'graph', graph: expect.objectContaining({ nodes: expect.objectContaining({ c_02: expect.objectContaining({ collapsed: false }) }) }) }))
  // The map as saved after the move: the parent is open now.
  const opened = useWorkspace.getState().view!
  useWorkspace.setState({ view: { ...opened, graph: { ...opened.graph!, nodes: { ...opened.graph!.nodes, c_02: { x: 40, y: 85, collapsed: false } } } } })
  vi.mocked(fake().change).mockClear()
  useToasts.getState().toasts.find((x) => x.action?.label === 'Undo')!.action!.run()
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'graph', graph: expect.objectContaining({ nodes: expect.objectContaining({ c_02: expect.objectContaining({ collapsed: true }) }) }) }))
})

it('[R-GRAPH-03] an ordinary drag only moves the node; tidy layout rewrites positions and keeps collapsed flags', async () => {
  render(<GraphView />)
  await act(async () => void (await (flowProps.onNodeDragStop as (e: unknown, n: unknown) => Promise<void>)({}, { id: 'c_03', position: { x: 600, y: 400 } })))
  expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'graph', graph: expect.objectContaining({ nodes: expect.objectContaining({ c_03: expect.objectContaining({ x: 600, y: 400 }) }) }) })
  expect(useToasts.getState().toasts).toHaveLength(0)
  vi.mocked(fake().change).mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'Tidy layout' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalled())
  const call = vi.mocked(fake().change).mock.calls[0]![1] as { kind: string; graph: { nodes: Record<string, { x: number; y: number }> } }
  expect(call.kind).toBe('graph')
  expect(call.graph.nodes.c_01).toMatchObject({ x: 0, y: 0 })
  expect(call.graph.nodes.c_02).toMatchObject({ x: 230, y: 76 })
})

it('[R-GRAPH-03] the tidy layout puts each level in a column and each concept on its own row, claims apart, and never loops on a cycle', () => {
  const placed = autoLayout(
    [
      { id: 'a', parent_id: 'root' },
      { id: 'b', parent_id: 'a' },
      { id: 'c', parent_id: 'a' },
      { id: 'd', parent_id: 'b' },
      { id: 'e', parent_id: 'root' },
      { id: 'x', parent_id: 'y' },
      { id: 'y', parent_id: 'x' }
    ],
    [{ id: 'cl_1' }, { id: 'cl_2' }]
  )
  expect(placed.a).toEqual({ x: 0, y: 0 })
  expect(placed.b).toEqual({ x: 230, y: 76 })
  expect(placed.d).toEqual({ x: 460, y: 152 })
  expect(placed.c).toEqual({ x: 230, y: 228 })
  expect(placed.e).toEqual({ x: 0, y: 304 })
  expect(Object.keys(placed)).toEqual(expect.arrayContaining(['x', 'y', 'cl_1', 'cl_2']))
  expect(placed.cl_1!.x).toBe(placed.cl_2!.x)
  expect(placed.cl_1!.x).toBeGreaterThan(placed.d!.x)
  const nodes = [
    { id: 'p', position: { x: 0, y: 0 } },
    { id: 'cl_9', position: { x: 5, y: 5 } }
  ]
  expect(dropTarget(nodes, { id: 'q', position: { x: 20, y: 10 } })?.id).toBe('p')
  expect(dropTarget(nodes, { id: 'q', position: { x: 300, y: 300 } })).toBeUndefined()
  expect(dropTarget(nodes, { id: 'cl_1', position: { x: 0, y: 0 } })).toBeUndefined()
})

it('[R-GRAPH-03] a move that was refused is not announced as done, and what is under a folded ancestor is hidden whatever the order of the list', async () => {
  vi.mocked(fake().change).mockResolvedValue('conflict')
  render(<GraphView />)
  const dragged = { id: 'c_03', position: { x: nodePos('c_02').x + 10, y: nodePos('c_02').y + 5 } }
  await act(async () => void (await (flowProps.onNodeDragStop as (e: unknown, n: unknown) => Promise<void>)({}, dragged)))
  await waitFor(() => expect(fake().change).toHaveBeenCalled())
  expect(useToasts.getState().toasts.map((t) => t.title)).not.toContain('“Light chains” moved under “Chain pairing”')
  expect(useToasts.getState().toasts.length).toBe(1)

  // The grandchild is listed before its parent and grandparent; folding the grandparent still hides both.
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: { g: { x: 0, y: 0, collapsed: true } }, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'child', title: 'Child', status: 'blind_spot', slug: 'child', file: 'concepts/child.md', depth: 2, parent_id: 'mid' },
        { id: 'mid', title: 'Mid', status: 'blind_spot', slug: 'mid', file: 'concepts/mid.md', depth: 1, parent_id: 'g' },
        { id: 'g', title: 'Grand', status: 'blind_spot', slug: 'g', file: 'concepts/g.md', depth: 0, parent_id: 'root' }
      ]
    })
  })
  await waitFor(() => expect((flowProps.nodes as unknown as { id: string; hidden?: boolean }[]).find((n) => n.id === 'child')?.hidden).toBe(true))
  const hidden = Object.fromEntries((flowProps.nodes as unknown as { id: string; hidden?: boolean }[]).map((n) => [n.id, !!n.hidden]))
  expect(hidden).toMatchObject({ child: true, mid: true, g: false })
})

it('[R-GRAPH-03] a drop never lands on a hidden concept, on the dragged one’s own parent, or on something below it', () => {
  const nodes = [
    { id: 'p', position: { x: 0, y: 0 } },
    { id: 'hidden', hidden: true, position: { x: 0, y: 0 } },
    { id: 'child', position: { x: 0, y: 0 } },
    { id: 'free', position: { x: 0, y: 0 } }
  ]
  const dragged = { id: 'd', position: { x: 5, y: 5 } }
  expect(dropTarget(nodes, dragged, new Set(['p', 'child']))?.id).toBe('free')
  expect(dropTarget(nodes, dragged, new Set(['p', 'child', 'free']))).toBeUndefined()
})

it('[R-GRAPH-03] the tidy layout gives a folded concept’s descendants no row, and leaves them where they were', () => {
  const concepts = [
    { id: 'a', parent_id: 'root' },
    { id: 'b', parent_id: 'a' },
    { id: 'c', parent_id: 'b' },
    { id: 'd', parent_id: 'root' }
  ]
  const placed = autoLayout(concepts, [], new Set(['a']))
  expect(Object.keys(placed).sort()).toEqual(['a', 'd'])
  expect(placed.d).toEqual({ x: 0, y: 76 })
})

it('[R-GRAPH-03] a folded concept shows how many it hides, its edges go too, and a concept without children has nothing to fold', async () => {
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: { c_01: { x: 0, y: 0, collapsed: true }, c_02: { x: 40, y: 85 } }, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'c_01', title: 'Core architecture', status: 'mastered', slug: 'core', file: 'concepts/core.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'kih', file: 'concepts/kih.md', depth: 1, parent_id: 'c_01' },
        { id: 'c_03', title: 'Light chains', status: 'blind_spot', slug: 'light', file: 'concepts/light.md', depth: 0, parent_id: 'root' }
      ]
    })
  })
  render(<GraphView />)
  const node = (flowProps.nodes as unknown as { id: string; hidden?: boolean; data: { label: React.ReactElement } }[]).find((n) => n.id === 'c_01')!
  const { container } = render(node.data.label)
  expect(container.querySelector('[data-testid="fold-badge"]')).toHaveTextContent('+1')
  const edges = (flowProps as unknown as { edges: { id: string; hidden?: boolean }[] }).edges
  expect(edges.find((e) => e.id === 'c_02')?.hidden).toBe(true)
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_03' }))
  expect(screen.queryByRole('button', { name: 'Collapse' })).not.toBeInTheDocument()
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_01' }))
  expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument()
})

it('[R-GRAPH-03] tidy layout can be undone in one step, and a concept opens from its panel with its claims counted', async () => {
  render(<GraphView />)
  fireEvent.click(screen.getByRole('button', { name: 'Tidy layout' }))
  await waitFor(() => expect(useToasts.getState().toasts[0]?.title).toBe('Layout tidied'))
  vi.mocked(fake().change).mockClear()
  useToasts.getState().toasts[0]!.action!.run()
  await waitFor(() =>
    expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'graph', graph: expect.objectContaining({ nodes: { c_01: { x: 0, y: 0 }, c_02: { x: 40, y: 85 } } }) })
  )
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_02' }))
  expect(screen.getByTestId('concept-claim-stats')).toHaveTextContent('0 claims')
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  const { useLearning } = await import('../../src/renderer/store/learning')
  expect(useLearning.getState().target).toMatchObject({ id: 'c_02', data: 'concept' })
})

it('[R-GRAPH-03] a new concept needs a name and is not sent twice', async () => {
  let finish!: (v: 'ok') => void
  vi.mocked(fake().change).mockImplementationOnce(() => new Promise((r) => (finish = r as never)))
  render(<GraphView />)
  fireEvent.click(screen.getByRole('button', { name: 'New concept' }))
  const add = screen.getByRole('button', { name: 'Add concept' })
  expect(add).toBeDisabled()
  fireEvent.change(screen.getByLabelText('New top-level concept…'), { target: { value: '  Name  ' } })
  fireEvent.click(add)
  expect(add).toBeDisabled()
  expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'add', title: 'Name', parent: 'root' })
  await act(async () => finish('ok'))
})

type FlowNode = { id: string; hidden?: boolean; style?: { opacity?: number }; data: { label: React.ReactNode } }
const flowNodes = () => flowProps.nodes as unknown as FlowNode[]

it('[R-GRAPH-04] a search dims every node whose title does not match, Enter brings the match into view, and the claims layer and a status can thin the map', async () => {
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: { c_01: { x: 0, y: 0 }, c_02: { x: 40, y: 85 } }, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'c_01', title: 'Core architecture', status: 'mastered', slug: 'core', file: 'concepts/core.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'kih', file: 'concepts/kih.md', depth: 1, parent_id: 'c_01' }
      ],
      claims: [{ id: 'cl_1', title: 'Knobs drive pairing', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_02'] }]
    })
  })
  render(<GraphView />)
  const fit = vi.fn()
  act(() => void (flowProps.onInit as unknown as (i: unknown) => void)({ fitView: fit }))
  fireEvent.change(screen.getByLabelText('Find a concept or claim'), { target: { value: 'pairing' } })
  expect(Object.fromEntries(flowNodes().map((n) => [n.id, n.style?.opacity]))).toEqual({ c_01: 0.3, c_02: 1, 'cl_1': 1 })
  fireEvent.keyDown(screen.getByLabelText('Find a concept or claim'), { key: 'Enter' })
  await waitFor(() => expect(fit).toHaveBeenCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({ id: 'c_02' })] })))
  fireEvent.change(screen.getByLabelText('Find a concept or claim'), { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Highlight status'), { target: { value: 'mastered' } })
  expect(Object.fromEntries(flowNodes().map((n) => [n.id, n.style?.opacity]))).toMatchObject({ c_01: 1, c_02: 0.3 })
  fireEvent.click(screen.getByRole('button', { name: 'Claims' }))
  expect(flowNodes().find((n) => n.id === 'cl_1')!.hidden).toBe(true)
  expect((flowProps.edges as unknown as { id: string }[]).some((e) => e.id.startsWith('cl_1'))).toBe(false)
})

it('[R-GRAPH-04] tidying brings the whole map into view afterwards', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<GraphView />)
    const fit = vi.fn()
    act(() => void (flowProps.onInit as unknown as (i: unknown) => void)({ fitView: fit }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Tidy layout' })))
    await act(async () => void vi.advanceTimersByTime(400))
    expect(fit).toHaveBeenCalledWith(expect.objectContaining({ duration: 300 }))
  } finally {
    vi.useRealTimers()
  }
})

it('[R-GRAPH-04] the +N badge of a folded concept expands it with one click, and the panel can move a concept to another parent or to the top', async () => {
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: { c_01: { x: 0, y: 0, collapsed: true }, c_02: { x: 40, y: 85 } }, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'c_01', title: 'Core architecture', status: 'mastered', slug: 'core', file: 'concepts/core.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'kih', file: 'concepts/kih.md', depth: 1, parent_id: 'c_01' },
        { id: 'c_03', title: 'Light chains', status: 'blind_spot', slug: 'light', file: 'concepts/light.md', depth: 0, parent_id: 'root' }
      ]
    })
  })
  render(<GraphView />)
  const label = flowNodes().find((n) => n.id === 'c_01')!.data.label
  const { unmount } = render(<>{label}</>)
  fireEvent.click(screen.getByTestId('fold-badge'))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'graph', graph: expect.objectContaining({ nodes: expect.objectContaining({ c_01: expect.objectContaining({ collapsed: false }) }) }) }))
  unmount()
  vi.mocked(fake().change).mockClear()
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_02' }))
  fireEvent.change(screen.getByLabelText('Parent of Chain pairing'), { target: { value: 'root' } })
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ id: 'c_02', parent_id: 'root' }) }))
})

it('[R-GRAPH-04] a claim is placed level with the concepts it relates to, and a drop needs the dragged box to really overlap the target', () => {
  const placed = autoLayout(
    [
      { id: 'a', parent_id: 'root' },
      { id: 'b', parent_id: 'root' },
      { id: 'c', parent_id: 'root' }
    ],
    [
      { id: 'cl_late', related_concepts: ['c'] },
      { id: 'cl_early', related_concepts: ['a'] },
      { id: 'cl_both', related_concepts: ['a', 'c'] },
      { id: 'cl_none' }
    ]
  )
  expect(placed.cl_early!.y).toBe(placed.a!.y)
  expect(placed.cl_late!.y).toBeGreaterThanOrEqual(placed.c!.y)
  // Two claims never share a row, and a claim with no concept goes last.
  const ys = ['cl_early', 'cl_both', 'cl_late', 'cl_none'].map((id) => placed[id]!.y)
  expect(new Set(ys).size).toBe(4)
  expect(ys).toEqual([...ys].sort((x, y) => x - y))
  const target = { id: 't', position: { x: 0, y: 0 }, measured: { width: 100, height: 40 } }
  // Barely touching does not count; covering a quarter of the smaller box does.
  expect(dropTarget([target], { id: 'd', position: { x: 95, y: 35 }, measured: { width: 100, height: 40 } })).toBeUndefined()
  expect(dropTarget([target], { id: 'd', position: { x: 50, y: 20 }, measured: { width: 100, height: 40 } })?.id).toBe('t')
})

it('[R-GRAPH-05] Enter walks through every match (Shift+Enter back) with a count, Esc clears the search, and the status highlight also dims claims that belong to other statuses', async () => {
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [
        { id: 'c_01', title: 'Pairing basics', status: 'mastered', slug: 'a', file: 'concepts/a.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'b', file: 'concepts/b.md', depth: 1, parent_id: 'c_01' },
        { id: 'c_03', title: 'Light chains', status: 'blind_spot', slug: 'c', file: 'concepts/c.md', depth: 0, parent_id: 'root' }
      ],
      claims: [{ id: 'cl_1', title: 'Knobs', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_02'] }]
    })
  })
  render(<GraphView />)
  const fit = vi.fn()
  act(() => void (flowProps.onInit as unknown as (i: unknown) => void)({ fitView: fit }))
  const box = screen.getByLabelText('Find a concept or claim')
  fireEvent.change(box, { target: { value: 'pairing' } })
  // Before the first jump the count is how many there are; "1/2" would claim a match was already visited.
  expect(screen.getByTestId('search-count').textContent).toBe('2')
  expect(screen.getByRole("button", { name: "Previous match" })).toBeEnabled()
  const focused = () => (fit.mock.calls.at(-1)![0] as { nodes: { id: string }[] }).nodes[0]!.id
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(focused()).toBe('c_01'))
  expect(screen.getByTestId('search-count')).toHaveTextContent('1/2')
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(focused()).toBe('c_02'))
  expect(screen.getByTestId('search-count')).toHaveTextContent('2/2')
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  await waitFor(() => expect(focused()).toBe('c_01'))
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(box).toHaveValue('')
  fireEvent.change(screen.getByLabelText('Highlight status'), { target: { value: 'mastered' } })
  expect(flowNodes().find((n) => n.id === 'cl_1')!.style?.opacity).toBe(0.3)
  fireEvent.change(screen.getByLabelText('Highlight status'), { target: { value: 'exploring' } })
  expect(flowNodes().find((n) => n.id === 'cl_1')!.style?.opacity).toBe(1)
  // The parent list keeps the tree's own order, with the concept's own parent in its place.
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'c_02' }))
  const options = [...screen.getByLabelText('Parent of Chain pairing').querySelectorAll('option')].map((o) => o.textContent?.trim())
  expect(options).toEqual(['Top level', 'Pairing basics', 'Light chains'])
})

it('[R-GRAPH-05] a search under a status highlight only finds what the highlight keeps lit', () => {
  useWorkspace.setState({
    view: sampleView({
      concepts: [
        { id: 'c_01', title: 'Pairing basics', status: 'mastered', slug: 'a', file: 'concepts/a.md', depth: 0, parent_id: 'root' },
        { id: 'c_02', title: 'Chain pairing', status: 'exploring', slug: 'b', file: 'concepts/b.md', depth: 0, parent_id: 'root' }
      ],
      claims: []
    })
  })
  render(<GraphView />)
  fireEvent.change(screen.getByLabelText('Find a concept or claim'), { target: { value: 'pairing' } })
  expect(screen.getByTestId('search-count').textContent).toBe('2')
  fireEvent.change(screen.getByLabelText('Highlight status'), { target: { value: 'mastered' } })
  expect(screen.getByTestId('search-count').textContent).toBe('1')
})

it('[R-GRAPH-03] the viewport is saved on top of the newest layout, not the one an older render saw', async () => {
  render(<GraphView />)
  const stale = flowProps.onMoveEnd as (e: unknown, v: { x: number; y: number; zoom: number }) => void
  const latest = { nodes: { c_01: { x: 99, y: 0 }, c_02: { x: 40, y: 85 } }, viewport: { x: 0, y: 0, zoom: 1 } }
  vi.mocked(fake().change).mockClear()
  useWorkspace.setState({ view: { ...useWorkspace.getState().view!, graph: latest } })
  stale({}, { x: 5, y: 6, zoom: 2 })
  const call = vi.mocked(fake().change).mock.calls[0]![1] as { graph: { nodes: Record<string, { x: number }>; viewport: unknown } }
  expect(call.graph.nodes.c_01!.x).toBe(99)
  expect(call.graph.viewport).toEqual({ x: 5, y: 6, zoom: 2 })
})

it('[R-GRAPH-03] a claim of a concept that is folded away hangs from the fold, once, instead of losing its line', () => {
  const view = useWorkspace.getState().view!
  useWorkspace.setState({
    view: {
      ...view,
      graph: { ...view.graph!, nodes: { ...view.graph!.nodes, c_01: { x: 0, y: 0, collapsed: true } } },
      claims: [{ id: 'cl_1', title: 'K', status: 'hypothesis', slug: 'k', file: 'claims/k.md', evidence_light: 'pending', rigor_light: 'untested', impact_alert: false, related_concepts: ['c_02', 'c_01'] }]
    }
  })
  render(<GraphView />)
  const edges = (flowProps as unknown as { edges: { id: string; source: string; hidden?: boolean }[] }).edges.filter((e) => e.id.startsWith('cl_1-'))
  expect(edges).toEqual([expect.objectContaining({ id: 'cl_1-c_01', source: 'c_01', hidden: false })])
})

it('[R-GRAPH-03] a view move that changes nothing is not written, and one that belongs to another workspace is not written either', () => {
  render(<GraphView />)
  const moved = flowProps.onMoveEnd as (e: unknown, v: { x: number; y: number; zoom: number }) => void
  vi.mocked(fake().change).mockClear()
  moved({}, { x: 0.2, y: 0.1, zoom: 1.001 })
  expect(fake().change).not.toHaveBeenCalled()
  useWorkspace.setState({ view: { ...useWorkspace.getState().view!, root: '/other' } })
  moved({}, { x: 50, y: 50, zoom: 2 })
  expect(fake().change).not.toHaveBeenCalled()
})

type FwNode = { id: string; style?: Record<string, unknown>; data: { label: React.ReactNode } }
const frameworkView = () =>
  sampleView({
    graph: { nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } },
    concepts: [
      { id: 'p', title: 'Antibody formats', status: 'exploring', slug: 'p', file: 'concepts/p.md', depth: 0, parent_id: 'root', role: 'pillar', coverage: 'covered', locked: true },
      { id: 'a', title: 'Knobs', status: 'blind_spot', slug: 'a', file: 'concepts/a.md', depth: 1, parent_id: 'p', coverage: 'covered' },
      { id: 'b', title: 'CrossMab', status: 'blind_spot', slug: 'b', file: 'concepts/b.md', depth: 1, parent_id: 'p', coverage: 'partial', prereqs: ['a'] },
      { id: 'g', title: 'Charge pairs', status: 'blind_spot', slug: 'g', file: 'concepts/g.md', depth: 1, parent_id: 'p', coverage: 'uncovered' }
    ]
  })

it('[R-FW-08] nodes show role, coverage, lock and the recommended entry; prerequisites are dashed arrows; a gap has a dashed border', async () => {
  const { useLearning } = await import('../../src/renderer/store/learning')
  useLearning.setState({ queue: [{ id: 'q1', question: 'Why knobs?', status: 'open', source: 'kickoff', parent_concept_id: 'a', created_at: '' } as never] })
  useWorkspace.setState({ view: frameworkView() })
  render(<GraphView />)
  const nodes = flowProps.nodes as unknown as FwNode[]
  const text = (id: string) => render(<>{nodes.find((n) => n.id === id)!.data.label}</>).container.textContent
  expect(text('p')).toContain('Pillar')
  expect(text('b')).toContain('Partly covered')
  expect(text('g')).toContain('Gap — no source yet')
  expect(text('a')).toContain('Start here')
  expect(text('b')).not.toContain('Start here')
  expect(nodes.find((n) => n.id === 'g')!.style!.border).toContain('dashed')
  expect(screen.getByTestId('legend-prereq')).toBeInTheDocument()
  expect(screen.getByTestId('legend-gap')).toBeInTheDocument()
  const edges = (flowProps as unknown as { edges: { id: string; source: string; target: string; style?: { strokeDasharray?: string } }[] }).edges
  expect(edges.find((e) => e.id === 'pre-a-b')).toMatchObject({ source: 'a', target: 'b', style: { strokeDasharray: '5 4' } })
  useLearning.setState({ queue: [] })
})

it('[R-FW-08] the selected node can be locked or unlocked, and says what it needs first', async () => {
  useWorkspace.setState({ view: frameworkView() })
  vi.mocked(fake().note).mockImplementation(async (_root: string, id: string) => ({ id, title: id, parent_id: 'p', status: 'blind_spot', related_raw: [], body: '', hash: 'h', locked: id === 'p' }))
  render(<GraphView />)
  await act(async () => void (flowProps.onNodeClick as (e: unknown, n: unknown) => void)({}, { id: 'b' }))
  expect(await screen.findByText('Learn first: Knobs')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Lock structure' })).toBeInTheDocument()
  await act(async () => void (flowProps.onNodeClick as (e: unknown, n: unknown) => void)({}, { id: 'p' }))
  expect(await screen.findByText(/You changed this node/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
  await waitFor(() => expect(fake().change).toHaveBeenCalledWith(expect.any(String), { kind: 'edit', note: expect.objectContaining({ id: 'p', locked: false }) }))
})

it('[R-FW-08] refreshing the framework reports the result once, and a missing source is said plainly', async () => {
  useWorkspace.setState({ view: frameworkView() })
  render(<GraphView />)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh framework' }))
  await waitFor(() => expect(useToasts.getState().toasts.map((t) => t.title)).toContain('Framework updated'))
  vi.mocked(fake().framework.refresh).mockResolvedValueOnce('no_source')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh framework' }))
  await waitFor(() => expect(useToasts.getState().toasts.map((t) => t.title)).toContain('Add a source first; the framework is built from your sources.'))
})

it('[R-FW-04] a prerequisite that points at nothing draws no legend entry and no line, and is not listed in the details', async () => {
  useWorkspace.setState({
    view: sampleView({
      graph: { nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } },
      concepts: [{ id: 'a', title: 'Knobs', status: 'blind_spot', slug: 'a', file: 'concepts/a.md', depth: 0, parent_id: 'root', prereqs: ['gone'] }]
    })
  })
  vi.mocked(fake().note).mockImplementation(async (_root: string, id: string) => ({ id, title: id, parent_id: 'root', status: 'blind_spot', related_raw: [], body: '', hash: 'h', prereqs: ['gone'] }))
  render(<GraphView />)
  expect(screen.queryByTestId('legend-prereq')).not.toBeInTheDocument()
  expect((flowProps as unknown as { edges: { id: string }[] }).edges.some((e) => e.id.startsWith('pre-'))).toBe(false)
  act(() => void (flowProps.onNodeClick as (e: unknown, n: { id: string }) => void)({}, { id: 'a' }))
  expect(screen.queryByText(/gone/)).not.toBeInTheDocument()
})

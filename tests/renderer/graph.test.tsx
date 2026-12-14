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

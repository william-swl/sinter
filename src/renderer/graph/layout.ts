export interface LayoutConcept {
  id: string
  parent_id?: string | null
}

export const COLUMN = 230
export const ROW = 76

/** R-GRAPH-03: a tidy tree — one column per level, one row per concept in reading order, claims in a column of their own. Positions only; no relation changes. */
export function autoLayout(concepts: LayoutConcept[], claims: { id: string }[], folded: ReadonlySet<string> = new Set()): Record<string, { x: number; y: number }> {
  const known = new Set(concepts.map((c) => c.id))
  const children = new Map<string, string[]>()
  const roots: string[] = []
  for (const c of concepts) {
    if (c.parent_id && known.has(c.parent_id) && c.parent_id !== c.id) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c.id])
    else roots.push(c.id)
  }
  const out: Record<string, { x: number; y: number }> = {}
  let row = 0
  let deepest = 0
  const place = (id: string, depth: number) => {
    if (out[id]) return
    out[id] = { x: depth * COLUMN, y: row++ * ROW }
    deepest = Math.max(deepest, depth)
    // A folded concept's descendants are out of sight: they take no row, and keep wherever they were.
    if (folded.has(id)) return
    for (const child of children.get(id) ?? []) place(child, depth + 1)
  }
  for (const root of roots) place(root, 0)
  // Anything left over sits in a parent cycle; it still gets a place (unless it is behind a fold).
  const byId = new Map(concepts.map((c) => [c.id, c.parent_id]))
  const hiddenBehind = (id: string): boolean => {
    const seen = new Set<string>()
    for (let at = byId.get(id); at && !seen.has(at); at = byId.get(at)) {
      if (folded.has(at)) return true
      seen.add(at)
    }
    return false
  }
  for (const c of concepts) if (!hiddenBehind(c.id)) place(c.id, 0)
  claims.forEach((c, i) => (out[c.id] = { x: (deepest + 1) * COLUMN + 40, y: i * ROW }))
  return out
}

/** R-GRAPH-03: the concept a dragged node is hovering over, if any (claims are never parents). */
export function dropTarget<T extends { id: string; hidden?: boolean; position: { x: number; y: number } }>(
  nodes: T[],
  dragged: { id: string; position: { x: number; y: number } },
  /** Concepts that make no sense as the new parent: its current parent and everything below the dragged one. */
  skip: ReadonlySet<string> = new Set()
): T | undefined {
  if (dragged.id.startsWith('cl_')) return undefined
  return nodes.find((n) => !n.hidden && !skip.has(n.id) && n.id !== dragged.id && !n.id.startsWith('cl_') && Math.abs(n.position.x - dragged.position.x) < 90 && Math.abs(n.position.y - dragged.position.y) < 38)
}

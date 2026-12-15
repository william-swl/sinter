export interface LayoutConcept {
  id: string
  parent_id?: string | null
}

export const COLUMN = 230
export const ROW = 76

/** R-GRAPH-03: a tidy tree — one column per level, one row per concept in reading order, claims in a column of their own. Positions only; no relation changes. */
export function autoLayout(concepts: LayoutConcept[], claims: { id: string; related_concepts?: string[] }[], folded: ReadonlySet<string> = new Set()): Record<string, { x: number; y: number }> {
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
  // A claim sits level with the concepts it relates to (their average row), pushed down just enough not to overlap the one above it.
  const wanted = claims.map((c, i) => {
    const ys = (c.related_concepts ?? []).flatMap((id) => (out[id] ? [out[id]!.y] : []))
    return { id: c.id, y: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Number.POSITIVE_INFINITY, i }
  })
  let floor = -ROW
  for (const w of [...wanted].sort((a, b) => a.y - b.y || a.i - b.i)) {
    floor = Math.max(w.y === Number.POSITIVE_INFINITY ? floor + ROW : w.y, floor + ROW)
    out[w.id] = { x: (deepest + 1) * COLUMN + 40, y: floor }
  }
  return out
}

/** The width and height of a node as drawn; before it is measured, a typical card. */
const sizeOf = (n: { measured?: { width?: number; height?: number } | undefined }) => ({ w: n.measured?.width ?? 180, h: n.measured?.height ?? 50 })

/** R-GRAPH-03: the concept a dragged node's box overlaps most (at least a quarter of the smaller box), if any; claims are never parents. */
export function dropTarget<T extends { id: string; hidden?: boolean; position: { x: number; y: number }; measured?: { width?: number; height?: number } | undefined }>(
  nodes: T[],
  dragged: { id: string; position: { x: number; y: number }; measured?: { width?: number; height?: number } | undefined },
  /** Concepts that make no sense as the new parent: its current parent and everything below the dragged one. */
  skip: ReadonlySet<string> = new Set()
): T | undefined {
  if (dragged.id.startsWith('cl_')) return undefined
  const a = sizeOf(dragged)
  let best: T | undefined
  let bestArea = 0
  for (const n of nodes) {
    if (n.hidden || skip.has(n.id) || n.id === dragged.id || n.id.startsWith('cl_')) continue
    const b = sizeOf(n)
    const w = Math.min(dragged.position.x + a.w, n.position.x + b.w) - Math.max(dragged.position.x, n.position.x)
    const h = Math.min(dragged.position.y + a.h, n.position.y + b.h) - Math.max(dragged.position.y, n.position.y)
    if (w <= 0 || h <= 0) continue
    const area = w * h
    if (area >= 0.25 * Math.min(a.w * a.h, b.w * b.h) && area > bestArea) {
      best = n
      bestArea = area
    }
  }
  return best
}

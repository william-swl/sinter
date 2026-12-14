import type { QueueItem } from '../../shared/schema'
export function nested(items: QueueItem[]) {
  const bySession = new Map(items.filter((q) => q.session_id).map((q) => [q.session_id, q]))
  const children = new Map<QueueItem | undefined, QueueItem[]>()
  for (const item of items) {
    // A pinned question stays where it was pinned — at the top — whatever it descends from; its own follow-ups still nest under it.
    const parent = item.parent_session_id && !item.pinned ? bySession.get(item.parent_session_id) : undefined
    const group = children.get(parent) ?? []
    group.push(item)
    children.set(parent, group)
  }
  const seen = new Set<string>()
  const result: { q: QueueItem; depth: number }[] = []
  function visit(q: QueueItem, depth: number) {
    if (seen.has(q.id)) return
    seen.add(q.id)
    result.push({ q, depth })
    children.get(q)?.forEach((child) => visit(child, depth + 1))
  }
  children.get(undefined)?.forEach((q) => visit(q, 0))
  items.forEach((q) => visit(q, 0))
  return result
}

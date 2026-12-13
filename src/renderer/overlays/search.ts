/**
 * R-DESK-09: fuzzy matching for ⌘K. A text that contains the query scores highest (earlier and tighter is better);
 * otherwise the query's letters must appear in order. `null` means no match. Case and spaces are ignored.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return 0
  const t = text.toLowerCase()
  const at = t.replace(/\s+/g, '').indexOf(q)
  if (at >= 0) return 1000 - at * 2 - (t.length - q.length) * 0.1
  let pos = 0
  let gaps = 0
  let last = -1
  for (const ch of q) {
    const found = t.indexOf(ch, pos)
    if (found < 0) return null
    if (last >= 0) gaps += found - last - 1
    last = found
    pos = found + 1
  }
  return 500 - gaps - t.length * 0.1
}

export interface Entry<T> {
  group: string
  label: string
  detail?: string
  value: T
}

/** The best `limit` matches of each group, groups in the order given, best first inside a group. */
export function search<T>(query: string, entries: Entry<T>[], groups: string[], limit = 5): Entry<T>[] {
  const scored = entries
    .map((e) => ({ e, s: Math.max(fuzzyScore(query, e.label) ?? -Infinity, (e.detail ? fuzzyScore(query, e.detail) : null) ?? -Infinity) - (e.detail ? 0.5 : 0) }))
    .filter((x) => x.s > -Infinity)
  return groups.flatMap((g) =>
    scored
      .filter((x) => x.e.group === g)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.e)
  )
}

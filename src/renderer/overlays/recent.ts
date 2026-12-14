/** R-DESK-14: the last things opened in a workspace, kept on this machine only (a few ids, never content). */
export type RecentRef = { kind: 'concept' | 'claim' | 'session' | 'raw'; id: string }

const MAX = 5
const key = (root: string) => `sinter.recent.${root}`

export function readRecent(root: string): RecentRef[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key(root)) ?? '[]') as unknown
    return Array.isArray(parsed) ? (parsed as RecentRef[]).filter((r) => r && typeof r.id === 'string' && typeof r.kind === 'string').slice(0, MAX) : []
  } catch {
    return []
  }
}

export function pushRecent(root: string, ref: RecentRef): void {
  try {
    const next = [ref, ...readRecent(root).filter((r) => !(r.kind === ref.kind && r.id === ref.id))].slice(0, MAX)
    localStorage.setItem(key(root), JSON.stringify(next))
  } catch {
    // Recents are a convenience; without storage the list just stays empty.
  }
}

/** The reference a tab stands for, or null for tabs that are not entities (INDEX, ledger, the web). */
export function recentFor(tab: { id: string; data?: string }, source: string | null): RecentRef | null {
  if (tab.data === 'concept') return { kind: 'concept', id: tab.id }
  if (tab.data === 'claim') return { kind: 'claim', id: tab.id }
  if (tab.data === 'chat') return { kind: 'session', id: tab.id }
  if (tab.data === 'source' && source) return { kind: 'raw', id: source }
  return null
}

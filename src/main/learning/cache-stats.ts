import { savedTokens, type CacheStats, type SessionCacheStats, type TaskCacheStats } from '../../shared/workspace'
import type { SessionFile } from './session-file'

/** R-OBS-08: the whole workspace in one line — replies of every session plus background calls; `turns` is how many of those there were. */
export function cacheSummary(sessions: SessionCacheStats[], background: TaskCacheStats[]): CacheStats['summary'] {
  const input = sessions.reduce((n, s) => n + s.input, 0) + background.reduce((n, b) => n + b.input, 0)
  const cacheRead = sessions.reduce((n, s) => n + s.cacheRead, 0) + background.reduce((n, b) => n + b.cacheRead, 0)
  const turns = sessions.reduce((n, s) => n + s.turns, 0) + background.reduce((n, b) => n + b.calls, 0)
  return { input, cacheRead, savedTokens: savedTokens(cacheRead), hitRate: input > 0 ? Math.min(1, cacheRead / input) : null, turns }
}

/** R-OBS-08: what a session's replies say about prompt-cache use. Failed and cancelled replies are not counted. */
export function sessionCacheStats({ meta, messages }: SessionFile): SessionCacheStats {
  const stats: SessionCacheStats = { id: meta.id, title: meta.title, turns: 0, input: 0, cacheRead: 0, last: null, unrecorded: 0 }
  for (const m of messages) {
    if (m.role !== 'assistant' || m.error) continue
    if (!m.usage) {
      stats.unrecorded++
      continue
    }
    stats.turns++
    stats.input += m.usage.input
    stats.cacheRead += m.usage.cacheRead
    stats.last = m.usage.input > 0 ? Math.min(1, m.usage.cacheRead / m.usage.input) : null
  }
  return stats
}

import type { SessionCacheStats } from '../../shared/workspace'
import type { SessionFile } from './session-file'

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
    stats.last = m.usage.input > 0 ? m.usage.cacheRead / m.usage.input : 0
  }
  return stats
}

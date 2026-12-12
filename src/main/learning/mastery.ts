import type { ConceptStatus, QueueItem } from '../../shared/schema'

/** R-Q-07: all non-archived questions of the concept resolved, at least one with a conclusion, concept exploring. */
export function shouldMaster(status: ConceptStatus, items: QueueItem[], conceptId: string): boolean {
  if (status !== 'exploring') return false
  const mine = items.filter((i) => i.parent_concept_id === conceptId && !i.archived)
  if (!mine.length || mine.some((i) => i.status !== 'resolved')) return false
  return mine.some((i) => Boolean(i.suspected_evidence?.draft_answer.trim()))
}

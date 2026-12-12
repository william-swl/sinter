import type { QuestionStatus } from '../../shared/schema'

/** R-Q-03: the complete transition table; anything else is rejected. */

export type QueueEvent = 'start' | 'suspect' | 'confirm' | 'reject'

const TRANSITIONS: Record<QueueEvent, Partial<Record<QuestionStatus, QuestionStatus>>> = {
  start: { open: 'exploring' },
  suspect: { open: 'suspected_resolved', exploring: 'suspected_resolved' },
  confirm: { suspected_resolved: 'resolved' },
  reject: { suspected_resolved: 'exploring' }
}

export function transition(status: QuestionStatus, event: QueueEvent): QuestionStatus | null {
  return TRANSITIONS[event][status] ?? null
}

/** R-Q-02: comparison key for duplicate detection. */
export function normalizeQuestion(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

export const MAX_EXCERPT = 500

/** R-Q-01: `/q question` → "question"; returns null when the input is not a slash command. */
export function parseSlashQ(input: string): string | null {
  const m = /^\/q(?:\s+|$)([\s\S]*)$/i.exec(input.trimStart())
  return m ? (m[1] ?? '').trim() : null
}

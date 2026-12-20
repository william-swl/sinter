import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { QueueItemSchema, type QueueItem } from '../../shared/schema'
import type { Writer } from '../fs/writer'
import type { Logger } from '../observability/logger'
import { MAX_EXCERPT, normalizeQuestion, transition, type QueueEvent } from './queue-machine'

export const QUEUE_FILE = '.workbench/queue.json'

export type NewQuestion = Pick<QueueItem, 'question' | 'source'> & Partial<Pick<QueueItem, 'source_ref' | 'parent_concept_id' | 'parent_session_id' | 'parent_summary' | 'parent_summary_finalized' | 'challenge_id' | 'impact' | 'conflict_flag'>>

export class TransitionError extends Error {
  constructor(id: string, status: string, event: string) {
    super(`Question ${id} cannot "${event}" from status "${status}"`)
    this.name = 'TransitionError'
  }
}

/** queue.json in memory; every mutation is persisted through the Writer (no snapshot, R-FS-08). */
export class QueueStore {
  private items: QueueItem[] = []
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly root: string,
    private readonly writer: Writer,
    private readonly onChange: (items: QueueItem[]) => void = () => {},
    private readonly logger?: Logger,
    private readonly now: () => Date = () => new Date()
  ) {}

  async load(): Promise<void> {
    let raw: unknown
    this.damaged = null
    try {
      raw = JSON.parse(await readFile(join(this.root, QUEUE_FILE), 'utf-8'))
      if (!Array.isArray(raw)) throw new Error('queue.json is not a list')
    } catch (e) {
      // Only "no file yet" is an empty queue; a file that cannot be read or parsed is kept as it is and never rewritten.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.damaged = (e as Error).message
        this.logger?.log('error.caught', { where: 'queue.load', error: e as Error })
      }
      raw = []
    }
    const list = raw as unknown[]
    this.items = []
    for (const entry of list) {
      const parsed = QueueItemSchema.safeParse(entry)
      if (parsed.success) this.items.push(parsed.data)
      else this.logger?.log('error.caught', { where: 'queue.load', id: (entry as { id?: unknown })?.id ?? null, issue: parsed.error.issues[0]?.message })
    }
  }

  /** Why queue.json could not be used, when it could not; while set, nothing is written. */
  private damaged: string | null = null

  all(): QueueItem[] {
    return this.items
  }

  get(id: string): QueueItem | undefined {
    return this.items.find((i) => i.id === id)
  }

  /** Serialize mutations and persist after each one. */
  private mutate<T>(fn: () => T): Promise<T> {
    const run = async () => {
      if (this.damaged !== null) throw new Error(`queue.json is damaged and was not changed: ${this.damaged}`)
      // What is in memory must be what is on disk: a change that could not be written is taken back.
      const backup = this.items.map((i) => ({ ...i }))
      let result: T
      try {
        result = fn()
        await this.writer.commit([{ path: QUEUE_FILE, content: `${JSON.stringify(this.items, null, 2)}\n` }], { actor: 'system', reason: 'queue' })
      } catch (e) {
        this.items = backup
        throw e
      }
      this.onChange(this.items)
      return result
    }
    const p = this.chain.then(run, run)
    this.chain = p.catch(() => undefined)
    return p
  }

  /** R-Q-01 / R-Q-02: add a question unless an unresolved duplicate exists. */
  add(input: NewQuestion): Promise<{ item: QueueItem; created: boolean }> {
    return this.mutate(() => {
      // R-Q-08: one question per claim challenge, even after it was answered or its wording changed.
      if (input.challenge_id && input.source_ref?.type === 'claim') {
        const same = this.items.find((i) => i.challenge_id === input.challenge_id && i.source_ref?.id_or_url === input.source_ref!.id_or_url)
        if (same) return { item: same, created: false }
      }
      // A long selection is cut first, so the same selection collected twice is one question, not two.
      const text = input.source === 'selection' ? input.question.trim().slice(0, MAX_EXCERPT) : input.question.trim()
      const key = normalizeQuestion(text)
      const existing = this.items.find((i) => i.status !== 'resolved' && normalizeQuestion(i.question) === key)
      if (existing) return { item: existing, created: false }
      const at = this.now()
      const question = text
      const item = QueueItemSchema.parse({
        ...input,
        question,
        ...(input.source_ref ? { source_ref: { ...input.source_ref, excerpt: input.source_ref.excerpt.slice(0, MAX_EXCERPT) } } : {}),
        id: `q_${ulid(at.getTime()).toLowerCase()}`,
        status: 'open',
        created_at: at.toISOString()
      })
      this.items.push(item)
      return { item, created: true }
    })
  }

  /** R-Q-03 */
  apply(id: string, event: QueueEvent, patch: Partial<QueueItem> = {}): Promise<QueueItem> {
    return this.mutate(() => {
      const item = this.items.find((i) => i.id === id)
      if (!item) throw new Error(`Unknown question: ${id}`)
      const next = transition(item.status, event)
      if (!next) throw new TransitionError(id, item.status, event)
      Object.assign(item, patch, { status: next }, event === 'reject' ? { suspected_evidence: null } : {})
      return item
    })
  }

  /** R-Q-04 and other non-status edits (parent summary back-fill, session link). */
  update(id: string, patch: Partial<Pick<QueueItem, 'pinned' | 'archived' | 'parent_summary' | 'parent_summary_finalized' | 'session_id'>>): Promise<QueueItem> {
    return this.mutate(() => {
      const item = this.items.find((i) => i.id === id)
      if (!item) throw new Error(`Unknown question: ${id}`)
      Object.assign(item, patch)
      return item
    })
  }

  /** R-Q-10: a question typed by hand and not yet explored may be reworded or deleted; nothing else may. */
  private editable(id: string): QueueItem {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error(`Unknown question: ${id}`)
    if (item.source !== 'manual' || item.status !== 'open') throw new Error('Only a question you typed yourself, not yet explored, can be changed or deleted')
    return item
  }

  reword(id: string, question: string): Promise<QueueItem> {
    return this.mutate(() => {
      const item = this.editable(id)
      const text = question.trim().slice(0, 500)
      if (!text) throw new Error('The question is empty')
      const key = normalizeQuestion(text)
      if (this.items.some((i) => i.id !== id && i.status !== 'resolved' && normalizeQuestion(i.question) === key)) throw new Error('The same question is already in the queue')
      item.question = text
      return item
    })
  }

  /** R-SNAP-07: questions filed under a concept that no longer exists (a rollback removed it) are kept, but filed under none. */
  releaseMissingConcepts(existing: Set<string>): Promise<number> {
    return this.mutate(() => {
      let released = 0
      for (const item of this.items) {
        if (item.parent_concept_id && !existing.has(item.parent_concept_id)) {
          item.parent_concept_id = null
          released++
        }
      }
      return released
    })
  }

  /** R-DESK-15: a deleted session no longer backs any card; questions it answered can be explored again. */
  detachSession(sessionId: string): Promise<void> {
    return this.mutate(() => {
      for (const item of this.items) {
        if (item.session_id === sessionId) item.session_id = null
        if (item.parent_session_id === sessionId) item.parent_session_id = null
      }
    })
  }

  /** R-DESK-15: the open challenges of a deleted claim have nothing left to point at; they are archived, not erased. */
  archiveClaimChallenges(claimId: string): Promise<void> {
    return this.mutate(() => {
      for (const item of this.items) if (item.source === 'claim_challenge' && item.source_ref?.id_or_url === claimId && item.status !== 'resolved') item.archived = true
    })
  }

  /** R-Q-11: a question not yet resolved can be moved under another concept, or out of any. */
  setConcept(id: string, conceptId: string | null): Promise<QueueItem> {
    return this.mutate(() => {
      const item = this.items.find((i) => i.id === id)
      if (!item) throw new Error(`Unknown question: ${id}`)
      if (item.status === 'resolved') throw new Error('A resolved question cannot be moved')
      item.parent_concept_id = conceptId
      return item
    })
  }

  remove(id: string): Promise<void> {
    return this.mutate(() => {
      this.editable(id)
      this.items = this.items.filter((i) => i.id !== id)
    })
  }

  updateMany(ids: string[], patch: Partial<Pick<QueueItem, 'parent_summary' | 'parent_summary_finalized'>>): Promise<void> {
    return this.mutate(() => {
      for (const item of this.items) if (ids.includes(item.id)) Object.assign(item, patch)
    })
  }
}

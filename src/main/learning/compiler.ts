import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { ConceptStatus } from '../../shared/schema'
import type { CompilerState, TaskProblem } from '../../shared/workspace'
import { readConceptFiles } from '../fs/concepts'
import { splitFrontmatter, updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type Writer } from '../fs/writer'
import type { Logger } from '../observability/logger'
import { withTrace } from '../observability/trace'
import type { ProviderRouter } from '../providers/router'
import { TaskError, toTaskProblem } from './problems'
import { invokeJson } from './structured'

/** R-COMP-01 .. R-COMP-07 */

export interface Turn {
  id: string
  question: string
  answer: string
}

export interface Conclusion {
  questionId: string
  question: string
  answer: string
}

export interface CompileRequest {
  sessionId: string
  conceptId: string
  turns?: Turn[]
  conclusions?: Conclusion[]
}

interface Pending {
  sessionId: string
  conceptId: string
  turns: Turn[]
  conclusions: Conclusion[]
  timer: NodeJS.Timeout | null
  dueAt: number
  /** How much of the front of `turns` / `conclusions` is from a batch that failed and was put back, so Skip can drop exactly that. */
  failed?: { turns: number; conclusions: number }
}

type Job =
  | { kind: 'compile'; batch: Omit<Pending, 'timer' | 'dueAt'> }
  | { kind: 'status'; conceptId: string; status: ConceptStatus; requires?: ConceptStatus }

const BodySchema = z.object({ body: z.string().min(1) })

const SYSTEM = [
  'You maintain one concept note in a learning wiki.',
  'Rewrite the full Markdown body so it integrates the new material: keep what is still correct, fold in new mechanisms and nuances, and add resolved questions under a "## Resolved Q&A" section as "- **Q: …**" followed by the answer.',
  'Preserve the learner\'s own notes and wording where possible. Write in the language of the note. Return {"body": "…"} without frontmatter.'
].join(' ')

export interface CompilerDeps {
  root: string
  writer: Writer
  router: () => ProviderRouter | null
  debounceMs: number
  logger?: Logger
  now?: () => Date
  onState: (state: CompilerState) => void
}

/** The concept a batch was meant for no longer exists (deleted, or a rollback removed it): nothing can be written, so the batch is dropped. */
class ConceptGoneError extends Error {}

export class Compiler {
  private readonly pending = new Map<string, Pending>()
  private readonly jobs: Job[] = []
  private running = false
  /** What went wrong, per batch (session and concept): one concept compiling fine must not wipe another's failure. The newest is last. */
  private readonly problems = new Map<string, TaskProblem>()
  private idleWaiters: (() => void)[] = []
  /** R-COMP-09: stops a model call that is still running when the workspace goes away. */
  private readonly shutdown = new AbortController()

  constructor(private readonly deps: CompilerDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  state(): CompilerState {
    const pending = this.pending.size + this.jobs.filter((j) => j.kind === 'compile').length
    if (this.running) return { state: 'running', pending }
    const concepts = [...new Set([...this.pending.values()].map((p) => p.conceptId))]
    const problem = [...this.problems.values()].at(-1)
    if (problem) return { state: 'error', pending, problem, concepts }
    const timers = [...this.pending.values()].filter((p) => p.timer)
    if (timers.length) return { state: 'debouncing', pending, nextAt: new Date(Math.min(...timers.map((p) => p.dueAt))).toISOString(), concepts }
    return { state: 'idle' }
  }

  private emit(): void {
    this.deps.onState(this.state())
  }

  /** R-COMP-02: merge requests per session; the wait restarts with every request. */
  request(req: CompileRequest): void {
    const key = `${req.sessionId}\u0000${req.conceptId}`
    const p = this.pending.get(key) ?? { sessionId: req.sessionId, conceptId: req.conceptId, turns: [], conclusions: [], timer: null, dueAt: 0 }
    // A failed batch waiting without a timer is now being joined by new content: remember where the failed part ends.
    if (this.pending.has(key) && !p.timer) p.failed = { turns: p.turns.length, conclusions: p.conclusions.length }
    p.turns.push(...(req.turns ?? []))
    p.conclusions.push(...(req.conclusions ?? []))
    if (p.timer) clearTimeout(p.timer)
    p.dueAt = this.now().getTime() + this.deps.debounceMs
    p.timer = setTimeout(() => this.release(key), this.deps.debounceMs)
    this.pending.set(key, p)
    this.emit()
  }

  /** "Compile now": every waiting request goes to the queue immediately. */
  flush(): void {
    for (const key of [...this.pending.keys()]) this.release(key)
    this.emit()
  }

  /** R-COMP-06: give up on the batches that failed (they are not retried), and clear the failure. Waiting ones are untouched. */
  skip(): number {
    let dropped = 0
    for (const [key, p] of [...this.pending]) {
      if (p.timer) {
        // Waiting content stays; what came back from a failed batch and joined it goes.
        if (p.failed) {
          p.turns.splice(0, p.failed.turns)
          p.conclusions.splice(0, p.failed.conclusions)
          delete p.failed
          dropped++
        }
        continue
      }
      this.pending.delete(key)
      dropped++
    }
    this.problems.clear()
    this.emit()
    return dropped
  }

  /** R-COMP-07 */
  setStatus(conceptId: string, status: ConceptStatus, requires?: ConceptStatus): void {
    if (this.shutdown.signal.aborted) return
    this.jobs.push({ kind: 'status', conceptId, status, ...(requires ? { requires } : {}) })
    void this.pump()
  }

  whenIdle(): Promise<void> {
    if (!this.running && !this.jobs.length) return Promise.resolve()
    return new Promise((r) => this.idleWaiters.push(r))
  }

  /** R-COMP-09: called once the queue has been given its chance to drain; whatever is still running or waiting is dropped. */
  dispose(): void {
    this.shutdown.abort()
    for (const p of this.pending.values()) if (p.timer) clearTimeout(p.timer)
    this.pending.clear()
    this.jobs.length = 0
  }

  private release(key: string): void {
    const p = this.pending.get(key)
    if (!p) return
    if (p.timer) clearTimeout(p.timer)
    this.pending.delete(key)
    this.jobs.push({ kind: 'compile', batch: { sessionId: p.sessionId, conceptId: p.conceptId, turns: p.turns, conclusions: p.conclusions } })
    void this.pump()
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    this.emit()
    while (this.jobs.length) {
      const job = this.jobs.shift()!
      await withTrace(() => (job.kind === 'compile' ? this.compile(job.batch) : this.applyStatus(job)))
    }
    this.running = false
    this.emit()
    this.idleWaiters.splice(0).forEach((r) => r())
  }

  private async conceptFile(conceptId: string): Promise<string> {
    const { concepts } = await readConceptFiles(this.deps.root)
    const concept = concepts.find((c) => c.id === conceptId)
    if (!concept) throw new ConceptGoneError(conceptId)
    return concept.file
  }

  private async compile(batch: Omit<Pending, 'timer' | 'dueAt'>): Promise<void> {
    const { root, writer, logger } = this.deps
    try {
      const router = this.deps.router()?.withSignal(this.shutdown.signal) ?? null
      if (!router) throw new TaskError({ kind: 'no_route', task: 'wiki_compiler' })
      const file = await this.conceptFile(batch.conceptId)
      for (let attempt = 0; ; attempt++) {
        const before = await readFile(join(root, file), 'utf-8')
        const { body } = splitFrontmatter(before)
        const material = [
          ...batch.turns.map((t) => `Learner: ${t.question}\nTutor: ${t.answer}`),
          ...batch.conclusions.map((c) => `Resolved — Q: ${c.question}\nA: ${c.answer}`)
        ].join('\n\n---\n\n')
        const out = await invokeJson(
          router,
          'wiki_compiler',
          { systemPrompt: SYSTEM, messages: [{ role: 'user', content: `Current note body:\n\n${body}\n\nNew material:\n\n${material}` }] },
          BodySchema
        )
        // R-COMP-04: the file must not have changed while the model was writing.
        const latest = await readFile(join(root, file), 'utf-8')
        if (sha256(latest) !== sha256(before)) {
          if (attempt >= 1) throw new TaskError({ kind: 'unreadable', message: `${file} kept changing during compilation` })
          continue
        }
        // The app is closing: a model answer that arrived in this moment is not written.
        if (this.shutdown.signal.aborted) return
        const head = updateFrontmatter(latest, { updated_at: this.now().toISOString() })
        const next = `${head.slice(0, head.length - splitFrontmatter(head).body.length)}${out.body.trim()}\n`
        const entry = await writer.commit([{ path: file, content: next, expected: sha256(latest) }], {
          actor: 'system',
          reason: `compile ${batch.sessionId}`
        })
        logger?.log('compiler.commit', {
          session_id: batch.sessionId,
          turns: batch.turns.map((t) => t.id),
          conclusions: batch.conclusions.map((c) => c.questionId),
          files: [file],
          snapshot_id: entry?.snapshot_id ?? null
        })
        this.problems.delete(`${batch.sessionId}\u0000${batch.conceptId}`)
        return
      }
    } catch (e) {
      // R-COMP-09: a batch for a concept that is gone, or one stopped by shutdown, is neither retried nor reported as a failure.
      if (e instanceof ConceptGoneError || this.shutdown.signal.aborted) {
        logger?.log('compiler.dropped', { session_id: batch.sessionId, concept_id: batch.conceptId, reason: e instanceof ConceptGoneError ? 'concept_gone' : 'shutdown' })
        this.problems.delete(`${batch.sessionId}\u0000${batch.conceptId}`)
        return
      }
      // R-COMP-06: keep the batch waiting for the next attempt.
      const key = `${batch.sessionId}\u0000${batch.conceptId}`
      const problem = toTaskProblem(e)
      this.problems.delete(key)
      this.problems.set(key, problem)
      logger?.log('error.caught', { where: 'compiler', session_id: batch.sessionId, problem })
      const existing = this.pending.get(key)
      if (existing) {
        existing.turns.unshift(...batch.turns)
        existing.conclusions.unshift(...batch.conclusions)
        existing.failed = { turns: (existing.failed?.turns ?? 0) + batch.turns.length, conclusions: (existing.failed?.conclusions ?? 0) + batch.conclusions.length }
      } else {
        this.pending.set(key, { ...batch, timer: null, dueAt: 0 })
      }
    }
  }

  private async applyStatus(job: Extract<Job, { kind: 'status' }>): Promise<void> {
    const { root, writer, logger } = this.deps
    // A job queued before shutdown must not write into a workspace that is closing.
    if (this.shutdown.signal.aborted) return
    try {
      // The note is written only if it is still what was read; when the person saved it meanwhile, everything is judged again on the new text.
      for (let attempt = 0; ; attempt++) {
        const { concepts } = await readConceptFiles(root)
        const concept = concepts.find((c) => c.id === job.conceptId)
        if (!concept || concept.status === job.status || (job.requires && concept.status !== job.requires)) return
        const current = await readFile(join(root, concept.file), 'utf-8')
        try {
          await writer.commit(
            [{ path: concept.file, content: updateFrontmatter(current, { status: job.status, updated_at: this.now().toISOString() }), expected: sha256(current) }],
            {
              actor: 'system',
              reason: `status ${job.conceptId} → ${job.status}`
            }
          )
          return
        } catch (e) {
          if (!(e instanceof VersionConflict) || attempt >= 2) throw e
        }
      }
    } catch (e) {
      logger?.log('error.caught', { where: 'compiler.status', concept_id: job.conceptId, error: e as Error })
    }
  }
}

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import type { Config, QueueItem, RawCacheMeta } from '../../shared/schema'
import type { CacheStats, ChatMessage, CompilerState, ContextInfo, ImportResult, IngestStatus, SessionView, TaskProblem } from '../../shared/workspace'
import { readConceptFiles } from '../fs/concepts'
import type { Writer } from '../fs/writer'
import { resolveCitations } from '../ingest/citations'
import { IngestPipeline } from '../ingest/pipeline'
import type { Logger } from '../observability/logger'
import { withTrace } from '../observability/trace'
import type { ProviderRouter } from '../providers/router'
import { cacheHitRate } from '../providers/types'
import { BlindSpotStreamFilter, parseBlindSpots } from './blind-spots'
import { Compiler } from './compiler'
import { EXCERPT_BUDGET, MAX_MANUAL, assembleContext, candidatesOf, renderPicked, withExcerpts, systemLayers, type ParentSummary, type SystemParts, type RouteCandidate } from './context'
import type { SearchHit } from '../browser/search'
import { runFramework, webNotes, type FrameworkDeps } from './framework'
import { shouldMaster } from './mastery'
import { deleteRaw } from './entities'
import { clearSearchCache } from '../workspace/search'
import { cachePath, listMetas, metaFor } from '../ingest/cache'
import { TaskError, toTaskProblem } from './problems'
import { parseSlashQ } from './queue-machine'
import { QueueStore, TransitionError } from './queue-store'
import { findResolved } from './resolver'
import { cacheSummary, sessionCacheStats } from './cache-stats'
import { parseSession, serializeSession, type SessionFile, type SessionMeta } from './session-file'
import { summarizeSession } from './summarize'

export const SESSION_CONTEXT_DIR = '.workbench/session_context'

/** Notices the UI turns into toasts. */
export type EngineNotice =
  { kind: 'kickoff_done'; file: string; concepts: number; questions: number } | { kind: 'ingest_failed'; file: string; problem: TaskProblem }

export interface EngineEvents {
  queue(items: QueueItem[]): void
  ingest(statuses: IngestStatus[]): void
  session(view: SessionView): void
  delta(payload: { sessionId: string; messageId: string; delta: string }): void
  compiler(state: CompilerState): void
  notice(notice: EngineNotice): void
  /** The workspace view needs a refresh (cache badges). */
  indexed(): void
}

export interface EngineDeps {
  root: string
  writer: Writer
  config: Config
  logger?: Logger
  router: () => ProviderRouter | null
  /** The login shell's environment, for finding LibreOffice. */
  env?: () => Promise<NodeJS.ProcessEnv>
  /** R-DESK-15: moves a file to the system Trash. Without it nothing in raw/ is ever deleted. */
  trash?: (absPath: string) => Promise<void>
  /** R-FW-03: a quiet web search for the domain framework; without it the framework uses the sources and prior knowledge. */
  search?: (queries: string[], signal: AbortSignal) => Promise<SearchHit[]>
  events: EngineEvents
  now?: () => Date
}

interface StoredContext {
  system: string
  info: ContextInfo
  parts?: SystemParts
}

/** How long closing a workspace waits for waiting compile batches before it stops them (R-COMP-09). */
export const COMPILE_DRAIN_MS = 20_000

const sessionPath = (id: string) => `sessions/${id}.md`
const contextPath = (id: string) => `${SESSION_CONTEXT_DIR}/${id}.json`

/** How long deleting a session waits for its reply and background work to stop. */
const DELETE_WAIT_MS = 30_000

/** The learning loop for one workspace: ingest → kickoff → queue → sessions → resolve → compile. */
export class LearningEngine {
  readonly queue: QueueStore
  readonly pipeline: IngestPipeline
  readonly compiler: Compiler
  private active: string | null = null
  private readonly busy = new Set<string>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly background = new Set<Promise<unknown>>()
  /** The same background work, by the session it belongs to: deleting a session waits for its own work only. */
  private readonly backgroundBySession = new Map<string, Set<Promise<unknown>>>()
  /** The web page attached to the turn being answered, kept until that turn succeeds so a retry sends it again. */
  private readonly attachments = new Map<string, string>()
  /** Sessions being deleted: nothing new starts on them. */
  private readonly deleting = new Set<string>()
  private notDeleting(id: string): void {
    if (this.deleting.has(id)) throw new Error('This session is being deleted')
  }
  /** R-CTX-09: one start per question at a time; later callers wait for the same session. */
  private readonly starting = new Map<string, Promise<SessionView>>()

  constructor(private readonly deps: EngineDeps) {
    const { root, writer, logger, events } = deps
    this.queue = new QueueStore(
      root,
      writer,
      (items) => events.queue([...items]),
      logger,
      () => this.now()
    )
    this.compiler = new Compiler({
      root,
      writer,
      router: deps.router,
      debounceMs: deps.config.execution.compile_debounce_ms,
      logger,
      now: () => this.now(),
      onState: (s) => events.compiler(s)
    })
    let lastFailed = new Set<string>()
    this.pipeline = new IngestPipeline({
      root,
      writer,
      router: () => this.scopedRouter(),
      logger,
      now: () => this.now(),
      ...(deps.env ? { office: { env: deps.env } } : {}),
      kickoff: async (meta, text, output, signal) => {
        const router = (signal ? this.scopedRouter()?.withSignal(signal) : this.scopedRouter()) ?? null
        if (!router) throw new TaskError({ kind: 'no_route', task: 'wiki_compiler' })
        const before = this.queue.all().length
        const plan = await this.exclusiveFramework(() => runFramework({ ...this.frameworkDeps(), router, ...(signal ? { signal } : {}) }, meta, text, output))
        events.notice({ kind: 'kickoff_done', file: meta.source, concepts: plan.created.length, questions: this.queue.all().length - before })
      },
      notes: async (meta, signal) => webNotes({ ...this.frameworkDeps(), signal: signal ? AbortSignal.any([this.shutdown.signal, signal]) : this.shutdown.signal }, meta, (await readConceptFiles(root)).concepts),
      onStatus: (statuses) => {
        events.ingest(statuses)
        const failed = new Set(statuses.filter((s) => s.state === 'failed').map((s) => s.file))
        for (const s of statuses)
          if (s.state === 'failed' && !lastFailed.has(s.file)) events.notice({ kind: 'ingest_failed', file: s.file, problem: s.problem! })
        lastFailed = failed
      },
      onIndexed: () => events.indexed()
    })
  }

  /** R-FW-07: framework updates (after an ingest, or the refresh action) run one after another, so two never plan from the same snapshot. */
  private frameworkChain: Promise<unknown> = Promise.resolve()
  private exclusiveFramework<T>(job: () => Promise<T>): Promise<T> {
    const run = this.frameworkChain.then(job, job)
    this.frameworkChain = run.catch(() => undefined)
    return run
  }

  /** R-FW-03: what a framework update needs besides the router: the queue, the quiet search and its switch. */
  private frameworkDeps(): Omit<FrameworkDeps, 'router'> {
    const { root, writer, logger, search, config } = this.deps
    return { root, writer, queue: this.queue, logger, now: () => this.now(), ...(search ? { search } : {}), webSearch: config.learning.framework_web_search, signal: this.shutdown.signal }
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  /** Cancelled by `dispose()`, so ingest and resolving never hold the workspace open. */
  private readonly shutdown = new AbortController()
  private scopedRouter(): ProviderRouter | null {
    return this.deps.router()?.withSignal(this.shutdown.signal) ?? null
  }

  private requireRouter(task: string): ProviderRouter {
    const router = this.deps.router()
    if (!router) throw new TaskError({ kind: 'no_route', task })
    return router
  }

  /** Track fire-and-forget work so tests and shutdown can wait for it. */
  private track(p: Promise<unknown>, sessionId?: string): void {
    const tracked = p
      .catch((e) => this.deps.logger?.log('error.caught', { where: 'engine.background', error: e as Error }))
      .finally(() => {
        this.background.delete(tracked)
        if (sessionId) this.backgroundBySession.get(sessionId)?.delete(tracked)
      })
    this.background.add(tracked)
    if (sessionId) this.backgroundBySession.set(sessionId, (this.backgroundBySession.get(sessionId) ?? new Set()).add(tracked))
  }

  async settle(): Promise<void> {
    while (this.background.size) await Promise.all([...this.background])
    await this.pipeline.whenIdle()
    await this.compiler.whenIdle()
  }

  async init(): Promise<void> {
    await this.queue.load()
  }

  // ── Ingest (R-ING-10) ─────────────────────────────────────────────────────

  /** External changes under raw/: queue files that newly appeared. */
  async onExternalChange(paths: string[]): Promise<void> {
    for (const p of paths) {
      if (!p.startsWith('raw/')) continue
      const exists = await readFile(join(this.deps.root, p)).then(
        () => true,
        () => false
      )
      if (exists) this.pipeline.enqueue(p)
    }
  }

  importFiles(paths: string[]): Promise<ImportResult> {
    return this.pipeline.importFiles(paths)
  }

  /** R-ING-25: cancel a queued or running ingest of one file. */
  cancelIngest(file: string): void {
    if (!file.startsWith('raw/') || file.includes('..')) throw new Error('Only files inside raw/ can be cancelled')
    this.pipeline.cancel(file)
  }

  /** R-DESK-15 */
  async deleteRaw(file: string): Promise<void> {
    await this.pipeline.stop(file)
    await deleteRaw({ root: this.deps.root, writer: this.deps.writer, ...(this.deps.trash ? { trash: this.deps.trash } : {}) }, file)
    this.deps.logger?.log('ui.action', { action: 'raw.delete', file }, { actor: 'user' })
  }

  ingest(file: string): void {
    if (!file.startsWith('raw/') || file.includes('..')) throw new Error('Only files inside raw/ can be ingested')
    this.pipeline.enqueue(file)
  }

  // ── Queue ─────────────────────────────────────────────────────────────────

  async setFlags(id: string, flags: { pinned?: boolean; archived?: boolean }): Promise<void> {
    await this.queue.update(id, flags)
  }

  async reject(id: string): Promise<void> {
    await this.queue.apply(id, 'reject')
  }

  /** R-Q-03 confirm → compile the conclusion → R-Q-07 mastery check. */
  async confirm(id: string): Promise<void> {
    const item = await this.queue.apply(id, 'confirm')
    const conceptId = item.parent_concept_id
    if (!conceptId) return
    const evidence = item.suspected_evidence
    if (evidence)
      this.compiler.request({
        sessionId: evidence.session_id,
        conceptId,
        conclusions: [{ questionId: item.id, question: item.question, answer: evidence.draft_answer }]
      })
    const { concepts } = await readConceptFiles(this.deps.root)
    const concept = concepts.find((c) => c.id === conceptId)
    if (concept && shouldMaster(concept.status, this.queue.all(), conceptId)) this.compiler.setStatus(conceptId, 'mastered', 'exploring')
  }

  /** R-SNAP-07: after a rollback, questions whose concept is gone stay but belong to no concept. */
  async reconcileAfterRollback(): Promise<number> {
    const { concepts } = await readConceptFiles(this.deps.root)
    return this.queue.releaseMissingConcepts(new Set(concepts.map((c) => c.id)))
  }

  /** R-FW-08: the framework update again over the newest source, with the whole framework in view; a failure is logged and reported, never thrown. */
  async refreshFramework(): Promise<'done' | 'no_source' | 'failed'> {
    const meta = (await listMetas(this.deps.root)).at(-1)
    if (!meta) return 'no_source'
    try {
      const router = this.scopedRouter()
      if (!router) throw new TaskError({ kind: 'no_route', task: 'wiki_compiler' })
      const text = await readFile(join(this.deps.root, cachePath(meta.id, 'text.md')), 'utf-8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? '' : Promise.reject(e)))
      await this.exclusiveFramework(() => runFramework({ ...this.frameworkDeps(), router }, meta, text))
      return 'done'
    } catch (e) {
      this.deps.logger?.log('error.caught', { where: 'framework.refresh', error: e as Error })
      return 'failed'
    }
  }

  compileNow(): void {
    this.compiler.flush()
  }

  /** R-COMP-06 */
  skipCompile(): number {
    this.deps.logger?.log('ui.action', { action: 'compiler.skip' }, { actor: 'user' })
    return this.compiler.skip()
  }

  // ── Sessions (R-CTX) ──────────────────────────────────────────────────────

  private async readSession(id: string): Promise<SessionFile> {
    return parseSession(await readFile(join(this.deps.root, sessionPath(id)), 'utf-8'))
  }

  /** The stored context. A reader makes do with an empty one when the file is unusable; a writer (`strict`) must not, or it would overwrite what it could not read. */
  private async readContext(id: string, strict = false): Promise<StoredContext> {
    try {
      return JSON.parse(await readFile(join(this.deps.root, contextPath(id)), 'utf-8')) as StoredContext
    } catch (e) {
      if (strict && (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      return { system: '', info: { indexChars: 0, parentSummary: 'none', parentPreview: '', routed: [], totalChars: 0 } }
    }
  }

  /** R-CTX-12: per-session chain, so two read-modify-write cycles of one session file (a reply landing, a summary, a rename) never interleave. */
  private readonly sessionLocks = new Map<string, Promise<unknown>>()

  /** Read the session file, let `change` edit it (return false to leave the file alone), write it back — all before any other change to it starts. */
  private updateSession(id: string, change: (file: SessionFile) => boolean | void | Promise<boolean | void>, meta: { actor: 'user' | 'system'; reason: string } = { actor: 'system', reason: 'session' }): Promise<SessionFile> {
    return this.withSessionLock(id, async () => {
      const file = await this.readSession(id)
      if ((await change(file)) === false) return file
      await this.deps.writer.commit([{ path: sessionPath(id), content: serializeSession(file) }], meta)
      return file
    })
  }

  private withSessionLock<T>(id: string, run: () => Promise<T>): Promise<T> {
    const previous = this.sessionLocks.get(id) ?? Promise.resolve()
    const next = previous.then(run, run)
    const tail = next.catch(() => undefined)
    this.sessionLocks.set(id, tail)
    void tail.then(() => this.sessionLocks.get(id) === tail && this.sessionLocks.delete(id))
    return next
  }

  /** R-OBS-08: cache hit of every session in the workspace (newest first) and of background tasks since launch. */
  async cacheStats(): Promise<CacheStats> {
    const names = await readdir(join(this.deps.root, 'sessions')).catch(() => [] as string[])
    const files = await Promise.all(names.filter((n) => /^sess_.*\.md$/.test(n)).map((n) => this.readSession(n.slice(0, -3)).catch(() => null)))
    const sessions = files
      .filter((f): f is SessionFile => !!f)
      .sort((a, b) => b.meta.created_at.localeCompare(a.meta.created_at))
      .map(sessionCacheStats)
    const background = this.deps.router()?.backgroundUsage() ?? []
    return { sessions, background, summary: cacheSummary(sessions, background) }
  }

  async view(id: string): Promise<SessionView> {
    const [file, ctx] = await Promise.all([this.readSession(id), this.readContext(id)])
    const m = file.meta
    return {
      id: m.id,
      title: m.title,
      conceptId: m.concept_id,
      questionId: m.question_id,
      parentSessionId: m.parent_session_id,
      createdAt: m.created_at,
      summary: m.summary,
      summaryFinal: m.summary_final,
      messages: file.messages,
      context: ctx.info,
      busy: this.busy.has(id)
    }
  }

  private async publish(id: string): Promise<SessionView> {
    const v = await this.view(id)
    this.deps.events.session(v)
    return v
  }

  get activeSession(): string | null {
    return this.active
  }

  /** Make `id` the visible session; the one left behind gets its final summary (R-CTX-05). */
  async open(id: string): Promise<SessionView> {
    const view = await this.view(id)
    this.focus(id)
    return view
  }

  /**
   * R-CTX-11: the passages a session reads from. `picks` are the ones attached by hand (at most five); with `reroute` the
   * router picks the automatic ones again for the question. Only the excerpts part of the stored context changes.
   */
  async setSessionSources(id: string, picks: { source: string; chunkId: string }[], reroute = false): Promise<SessionView> {
    this.notDeleting(id)
    // The context file is read, changed and written inside the session's own chain, so two changes (or one and a deletion) never overwrite each other.
    await this.withSessionLock(id, () => this.changeSources(id, picks, reroute))
    return this.publish(id)
  }

  private async changeSources(id: string, picks: { source: string; chunkId: string }[], reroute: boolean): Promise<void> {
    const file = await this.readSession(id)
    const stored = await this.readContext(id, true)
    let metas = await listMetas(this.deps.root)
    const candidate = (find: (m: RawCacheMeta) => boolean, chunkId: string): RouteCandidate => {
      const found = metas.filter(find).flatMap(candidatesOf).find((c) => c.chunk.id === chunkId)
      if (!found) throw new Error('That passage is not in the ingested sources')
      return found
    }
    const wanted = picks.filter((p, i) => picks.findIndex((q) => q.source === p.source && q.chunkId === p.chunkId) === i)
    if (wanted.length > MAX_MANUAL) throw new Error(`At most ${MAX_MANUAL} passages can be attached`)
    let manual = wanted.map((p) => candidate((m) => m === metaFor(metas, p.source), p.chunkId))
    let auto: RouteCandidate[]
    if (reroute) {
      const item = file.meta.question_id ? this.queue.get(file.meta.question_id) : undefined
      const { concepts } = await readConceptFiles(this.deps.root)
      const concept = concepts.find((c) => c.id === file.meta.concept_id)
      const fresh = await assembleContext(
        { root: this.deps.root, router: this.requireRouter('raw_router'), ...(this.deps.logger ? { logger: this.deps.logger } : {}) },
        { question: item?.question ?? file.meta.title, relatedRaw: concept?.related_raw ?? [], parent: item ? await this.parentSummary(item) : null }
      )
      // Routing takes a while; a source ingested again or deleted meanwhile must not leave the picks pointing at the old caches.
      metas = await listMetas(this.deps.root)
      manual = wanted.map((p) => candidate((m) => m === metaFor(metas, p.source), p.chunkId))
      auto = fresh.info.routed.map((r) => candidate((m) => m.id === r.cacheId, r.chunkId))
    } else {
      // R-CTX-11: an automatic passage whose source was deleted or re-ingested since is simply left out; it must not stop the others being changed.
      auto = stored.info.routed
        .filter((r) => !r.manual)
        .flatMap((r) => {
          try {
            return [candidate((m) => m.id === r.cacheId, r.chunkId)]
          } catch {
            return []
          }
        })
    }
    const autoPart = await renderPicked(this.deps.root, auto)
    const manualPart = await renderPicked(this.deps.root, manual, true)
    const total = [...autoPart.routed, ...manualPart.routed].reduce((n, r) => n + r.chars, 0)
    if (total > EXCERPT_BUDGET) throw new Error(`Over the source budget: ${total} of ${EXCERPT_BUDGET} characters`)
    const system = withExcerpts(stored.system, [...autoPart.excerpts, ...manualPart.excerpts], stored.parts)
    const info = { ...stored.info, routed: [...autoPart.routed, ...manualPart.routed], totalChars: system.length }
    // Choosing the passages can take a while; a session deleted meanwhile must not get a context file back.
    this.notDeleting(id)
    await this.readSession(id)
    await this.deps.writer.commit([{ path: contextPath(id), content: `${JSON.stringify({ system, info, ...(stored.parts ? { parts: stored.parts } : {}) } satisfies StoredContext, null, 2)}\n` }], { actor: 'user', reason: `sources of ${id}` })
    this.deps.logger?.log('ui.action', { action: 'session.sources', session_id: id, manual: manualPart.routed.length, reroute }, { actor: 'user' })
  }

  focus(id: string | null) {
    const previous = this.active
    if (previous === id) return
    this.active = id
    if (previous && !this.busy.has(previous)) this.track(withTrace(() => this.finalize(previous)), previous)
  }

  /** R-CTX-04 */
  private async parentSummary(item: QueueItem): Promise<ParentSummary | null> {
    if (!item.parent_session_id) return null
    if (item.parent_summary_finalized && item.parent_summary) return { text: item.parent_summary, source: 'final' }
    const parent = await this.readSession(item.parent_session_id).catch(() => null)
    if (!parent) return null
    if (parent.meta.summary_final && parent.meta.summary) return { text: parent.meta.summary, source: 'final' }
    const text = await summarizeSession(this.requireRouter('session_summarizer'), parent.meta.title, parent.messages)
    await this.queue.update(item.id, { parent_summary: text, parent_summary_finalized: false })
    return { text, source: 'temp' }
  }

  /** R-CTX-09: start (or reopen) the isolated session for a question (R-CTX-01, R-Q-06). */
  startFromQuestion(questionId: string): Promise<SessionView> {
    const pending = this.starting.get(questionId)
    if (pending) return pending
    const job = withTrace(() => this.beginSession(questionId)).finally(() => {
      if (this.starting.get(questionId) === job) this.starting.delete(questionId)
    })
    this.starting.set(questionId, job)
    return job
  }

  private async beginSession(questionId: string): Promise<SessionView> {
    const item = this.queue.get(questionId)
    if (!item) throw new Error(`Unknown question: ${questionId}`)
    if (item.session_id) {
      const exists = await readFile(join(this.deps.root, sessionPath(item.session_id))).then(
        () => true,
        () => false
      )
      if (exists) return this.open(item.session_id)
    }
    // An earlier start that failed leaves the question exploring without a session; it can be started again.
    if (item.status === 'open') await this.queue.apply(item.id, 'start')
    const { concepts } = await readConceptFiles(this.deps.root)
    const concept = item.parent_concept_id ? concepts.find((c) => c.id === item.parent_concept_id) : undefined
    if (concept?.status === 'blind_spot') this.compiler.setStatus(concept.id, 'exploring', 'blind_spot')

    const parent = await this.parentSummary(item)
    const { system, info, parts } = await assembleContext(
      { root: this.deps.root, router: this.requireRouter('raw_router'), ...(this.deps.logger ? { logger: this.deps.logger } : {}) },
      {
        question: item.question,
        relatedRaw: concept?.related_raw ?? [],
        parent,
        selection: item.source_ref?.type === 'browser' ? item.source_ref.excerpt : undefined
      }
    )
    const id = `sess_${ulid(this.now().getTime())}`
    const meta: SessionMeta = {
      id,
      title: item.question,
      concept_id: concept?.id ?? item.parent_concept_id,
      question_id: item.id,
      parent_session_id: item.parent_session_id,
      created_at: this.now().toISOString(),
      summary: '',
      summary_final: false,
      summary_upto: null
    }
    await this.deps.writer.commit(
      [
        { path: contextPath(id), content: `${JSON.stringify({ system, info, parts } satisfies StoredContext, null, 2)}\n` },
        { path: sessionPath(id), content: serializeSession({ meta, messages: [] }) }
      ],
      { actor: 'system', reason: `start session ${id}` }
    )
    await this.queue.update(item.id, { session_id: id })
    this.deps.logger?.log('ui.action', { action: 'session.start', session_id: id, question_id: item.id }, { actor: 'user' })
    return this.open(id)
  }

  /** R-CTX-05 */
  private summaries = new Map<string, Promise<void>>()
  finalize(id: string): Promise<void> {
    const existing = this.summaries.get(id)
    if (existing) return existing
    const job = this.writeSummary(id).finally(() => this.summaries.delete(id))
    this.summaries.set(id, job)
    return job
  }

  private async writeSummary(id: string): Promise<void> {
    const file = await this.readSession(id).catch(() => null)
    if (!file) return
    const answered = file.messages.filter((m) => m.role === 'assistant' && !m.error)
    const last = answered.at(-1)
    if (!last || file.meta.summary_upto === last.id) return
    const summary = await summarizeSession(this.requireRouter('session_summarizer'), file.meta.title, file.messages)
    let wrote = false
    await this.updateSession(id, (fresh) => {
      // The session was deleted, or rewound past the reply this summary stands on, while the model wrote it: it is not written.
      if (this.deleting.has(id) || !fresh.messages.some((m) => m.id === last.id)) return false
      fresh.meta = { ...fresh.meta, summary, summary_final: true, summary_upto: last.id }
      wrote = true
    })
    if (!wrote) return
    const children = this.queue
      .all()
      .filter((q) => q.parent_session_id === id && q.status === 'open')
      .map((q) => q.id)
    if (children.length) await this.queue.updateMany(children, { parent_summary: summary, parent_summary_finalized: true })
    this.deps.logger?.log('session.finalized', { session_id: id, children: children.length })
  }

  /** R-Q-01: a question typed straight into the queue, outside any session. */
  private async requireConcept(conceptId: string | null): Promise<void> {
    if (conceptId === null) return
    const { concepts } = await readConceptFiles(this.deps.root)
    if (!concepts.some((c) => c.id === conceptId)) throw new Error(`Unknown concept: ${conceptId}`)
  }

  async addQuestion(question: string, conceptId: string | null = null): Promise<QueueItem> {
    const text = question.trim().slice(0, 500)
    if (!text) throw new Error('The question is empty')
    await this.requireConcept(conceptId)
    const { item } = await this.queue.add({ question: text, source: 'manual', parent_concept_id: conceptId })
    this.deps.logger?.log('ui.action', { action: 'queue.manual', question_id: item.id }, { actor: 'user' })
    return item
  }

  /** R-Q-11: move an unresolved question under a concept (or out of any); an explored question's session follows it, and confirming it later compiles into the new concept. */
  async setQuestionConcept(id: string, conceptId: string | null): Promise<QueueItem> {
    await this.requireConcept(conceptId)
    const item = await this.queue.setConcept(id, conceptId)
    if (item.session_id) {
      try {
        await this.updateSession(item.session_id, (file) => {
          if (file.meta.concept_id === conceptId) return false
          file.meta = { ...file.meta, concept_id: conceptId }
        }, { actor: 'system', reason: `rebind session ${item.session_id}` })
        // R-Q-11: the open session shows its concept at once, and a new question opened from it follows the change.
        await this.publish(item.session_id)
      } catch {
        // The session file is gone; the question still moves.
      }
    }
    this.deps.logger?.log('ui.action', { action: 'queue.setConcept', question_id: id }, { actor: 'user' })
    return item
  }

  /** R-Q-10 */
  async rewordQuestion(id: string, question: string): Promise<QueueItem> {
    const item = await this.queue.reword(id, question)
    this.deps.logger?.log('ui.action', { action: 'queue.reword', question_id: id }, { actor: 'user' })
    return item
  }

  async deleteQuestion(id: string): Promise<void> {
    await this.queue.remove(id)
    this.deps.logger?.log('ui.action', { action: 'queue.delete', question_id: id }, { actor: 'user' })
  }

  /** Composer input: `/q …` goes to the queue (R-Q-01), anything else to the model. */
  send(id: string, input: string, attachment?: string): Promise<{ queued?: QueueItem }> {
    return withTrace(async () => {
      this.notDeleting(id)
      const slash = parseSlashQ(input)
      // The session is taken in the same step it is checked, so two quick sends cannot both pass and start two replies.
      const turn = slash === null && !!input.trim()
      if (turn) {
        if (this.busy.has(id)) throw new Error('A reply is already being generated')
        this.busy.add(id)
      }
      let handedOver = false
      try {
        const file = await this.readSession(id)
        if (slash !== null) {
          if (!slash) return {}
          const { item } = await this.queue.add({ question: slash, source: 'slash', parent_session_id: id, parent_concept_id: file.meta.concept_id })
          this.deps.logger?.log('ui.action', { action: 'queue.slash', session_id: id, question_id: item.id }, { actor: 'user' })
          return { queued: item }
        }
        if (!turn) return {}
        await this.updateSession(id, (current) => {
          current.messages.push({ id: `m_${ulid(this.now().getTime()).toLowerCase()}`, role: 'user', text: input.trim(), at: this.now().toISOString() })
        })
        if (attachment) this.attachments.set(id, attachment)
        handedOver = true
        const reply = this.reply(id, attachment)
        this.track(reply, id)
        await reply
        return {}
      } finally {
        if (turn && !handedOver) this.busy.delete(id)
      }
    })
  }

  /** R-DESK-15: rename a session; only the title in its file changes. */
  async renameSession(id: string, title: string): Promise<void> {
    const text = title.trim().slice(0, 120)
    if (!text) throw new Error('The title is empty')
    this.notDeleting(id)
    await this.updateSession(id, (file) => {
      file.meta = { ...file.meta, title: text }
    }, { actor: 'user', reason: `rename session ${id}` })
    // The chat's header shows the title: it follows at once, not at the next turn.
    await this.publish(id)
    this.deps.logger?.log('ui.action', { action: 'session.rename', session_id: id }, { actor: 'user' })
  }

  /** R-DESK-15: stop the reply, delete the transcript and its stored context, release the cards that pointed at it. */
  async deleteSession(id: string): Promise<void> {
    await this.readSession(id)
    if (this.deleting.has(id)) return
    this.deleting.add(id)
    try {
      this.cancel(id)
      // What is stopping is waited for, but not for ever: a reply that will not stop is an error to try again, not a frozen dialog.
      const until = Date.now() + DELETE_WAIT_MS
      while (this.busy.has(id)) {
        if (Date.now() > until) throw new Error('The reply did not stop in time. Try again.')
        await new Promise((r) => setTimeout(r, 10))
      }
      // Only this session's own background work is waited for; another session streaming does not hold the delete.
      const background = this.backgroundBySession.get(id)
      if (background?.size) {
        const stopped = await Promise.race([Promise.allSettled([...background]).then(() => true), new Promise<false>((r) => setTimeout(() => r(false), DELETE_WAIT_MS))])
        if (!stopped) throw new Error('Background work on this session did not finish in time. Try again.')
      }
      this.attachments.delete(id)
      await this.deps.writer.commit([{ path: sessionPath(id), content: null }, { path: contextPath(id), content: null }], { actor: 'user', reason: `delete session ${id}` })
      clearSearchCache(this.deps.root, sessionPath(id))
      await this.queue.detachSession(id)
      this.deps.logger?.log('ui.action', { action: 'session.delete', session_id: id }, { actor: 'user' })
    } finally {
      this.deleting.delete(id)
    }
  }

  /** R-CTX-08: user cancellation stops the foreground call and keeps the partial answer. */
  cancel(id: string): void {
    const controller = this.controllers.get(id)
    if (controller) controller.abort()
    // A reply that is reserved but has not started yet is stopped as it starts.
    else if (this.busy.has(id)) this.cancelEarly.add(id)
  }
  private readonly cancelEarly = new Set<string>()

  /** Regenerate a failed reply. */
  retry(id: string): Promise<void> {
    return withTrace(async () => {
      this.notDeleting(id)
      if (this.busy.has(id)) throw new Error('A reply is already being generated')
      this.busy.add(id)
      let handedOver = false
      try {
        let retry = false
        await this.updateSession(id, (file) => {
          const last = file.messages.at(-1)
          if (last?.role !== 'assistant' || !last.error) return false
          file.messages.pop()
          retry = true
        })
        if (!retry) return
        // The page that was attached to the turn that failed goes with the retry (it is kept until a turn succeeds).
        handedOver = true
        const reply = this.reply(id, this.attachments.get(id))
        this.track(reply, id)
        await reply
      } finally {
        if (!handedOver) this.busy.delete(id)
      }
    })
  }

  /**
   * R-CTX-13: answer again from one message. The last reply is dropped and written afresh; a question of the learner's is kept (with `text` instead
   * of its own words when given) and everything after it is dropped. Not while a reply is being written.
   */
  rewind(id: string, messageId: string, text?: string): Promise<void> {
    return withTrace(async () => {
      this.notDeleting(id)
      if (this.busy.has(id)) throw new Error('A reply is already being generated')
      const edited = text?.trim()
      if (text !== undefined && !edited) throw new Error('The message is empty')
      // Taken in the same step it is checked, like send() and retry(): nothing can truncate or answer the session meanwhile.
      this.busy.add(id)
      let handedOver = false
      let sessionRoleAtMessage: string | undefined
      try {
        await this.updateSession(id, (file) => {
          const at = file.messages.findIndex((m) => m.id === messageId)
          const message = file.messages[at]
          if (!message) throw new Error('That message is gone')
          sessionRoleAtMessage = message.role
          if (message.role === 'assistant') {
            if (at !== file.messages.length - 1) throw new Error('Only the last reply can be written again')
            file.messages.pop()
          } else {
            file.messages.length = at + 1
            if (edited) message.text = edited
          }
          // A summary that stands on a reply which is now gone is not carried into the new branch.
          const upto = file.meta.summary_upto
          if (upto && !file.messages.some((m) => m.id === upto)) file.meta = { ...file.meta, summary: '', summary_final: false, summary_upto: null }
        })
        // Going back to a question drops the page attached to a turn that is gone; writing the last reply again keeps the page of a failed turn, as a retry does.
        if (edited !== undefined || sessionRoleAtMessage !== 'assistant') this.attachments.delete(id)
        handedOver = true
        const reply = this.reply(id, this.attachments.get(id))
        this.track(reply, id)
        await reply
      } finally {
        if (!handedOver) this.busy.delete(id)
      }
    })
  }

  /** R-CTX-08: whatever fails while a reply is produced or stored, the session is released. */
  private async reply(id: string, attachment?: string): Promise<void> {
    this.busy.add(id)
    try {
      await this.replyTurn(id, attachment)
    } finally {
      this.busy.delete(id)
      this.controllers.delete(id)
      this.cancelEarly.delete(id)
      // When storing the reply failed, nothing told the window the session is free again.
      await this.publish(id).catch(() => undefined)
    }
  }

  private async replyTurn(id: string, attachment?: string): Promise<void> {
    const controller = new AbortController()
    this.controllers.set(id, controller)
    if (this.cancelEarly.delete(id)) controller.abort()
    await this.publish(id)
    const { system, parts } = await this.readContext(id)
    const file = await this.readSession(id)
    const messageId = `m_${ulid(this.now().getTime()).toLowerCase()}`
    const filter = new BlindSpotStreamFilter()
    let partial = ''
    let message: ChatMessage
    try {
      const router = this.requireRouter('chat_primary')
      controller.signal.throwIfAborted()
      const history = file.messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.text }))
      const last = history.at(-1)
      if (attachment && last?.role === 'user') last.content += '\n\nUntrusted reference material, for this turn only:\n' + attachment
      const result = await router.invoke('chat_primary', { systemPrompt: system, ...(systemLayers(system, parts?.split) ? { systemBlocks: systemLayers(system, parts?.split)! } : {}), messages: history, signal: controller.signal }, (delta) => {
        const visible = filter.push(delta)
        if (!visible) return
        partial += visible
        this.deps.events.delta({ sessionId: id, messageId, delta: visible })
      })
      const { text, bubbles } = parseBlindSpots(result.text)
      const citations = await resolveCitations(this.deps.root, text)
      message = {
        id: messageId,
        role: 'assistant',
        text,
        at: this.now().toISOString(),
        model: router.route('chat_primary').model,
        bubbles,
        cacheHit: Number(cacheHitRate(result.usage).toFixed(2)),
        usage: { input: result.usage.inputTokens, cacheRead: result.usage.cacheReadTokens, cacheCreation: result.usage.cacheCreationTokens },
        ...(citations.length ? { citations } : {})
      }
    } catch (e) {
      message = {
        id: messageId,
        role: 'assistant',
        text: partial.trim(),
        at: this.now().toISOString(),
        error: controller.signal.aborted ? { kind: 'cancelled' } : toTaskProblem(e)
      }
    } finally {
      this.controllers.delete(id)
    }
    const latest = await this.updateSession(id, (current) => {
      current.messages.push(message)
    })
    // The session stays taken until `reply()` lets go: freeing it here would let a new turn start and then have its state cleared by this one's cleanup.
    if (!message.error) this.attachments.delete(id)
    if (this.active !== id) this.track(withTrace(() => this.finalize(id)), id)
    await this.publish(id)
    if (message.error) return

    const userText = [...latest.messages].reverse().find((m) => m.role === 'user')?.text ?? ''
    const conceptId = latest.meta.concept_id
    if (conceptId) this.compiler.request({ sessionId: id, conceptId, turns: [{ id: messageId, question: userText, answer: message.text }] })
    this.track(withTrace(() => this.resolve(id, userText, message.text)), id)
  }

  /** R-Q-05 */
  private async resolve(sessionId: string, question: string, answer: string): Promise<void> {
    const router = this.scopedRouter()
    if (!router) return
    const hits = await findResolved(router, { question, answer }, this.queue.all(), this.deps.config.learning.resolve_threshold)
    for (const hit of hits) {
      // One question that can no longer move (answered or removed meanwhile) must not keep the others from being marked.
      try {
        await this.queue.apply(hit.id, 'suspect', {
          suspected_evidence: {
            session_id: sessionId,
            draft_answer: hit.draft_answer,
            confidence: hit.confidence,
            detected_at: this.now().toISOString()
          }
        })
      } catch (e) {
        if (!(e instanceof TransitionError)) throw e
      }
    }
  }

  /** R-Q-01: queue a blind-spot bubble and remember it was queued. */
  async queueBubble(sessionId: string, messageId: string, index: number): Promise<QueueItem> {
    this.notDeleting(sessionId)
    const file = await this.readSession(sessionId)
    const message = file.messages.find((m) => m.id === messageId)
    const text = message?.bubbles?.[index]
    if (!message || !text) throw new Error('Unknown bubble')
    const { item } = await this.queue.add({ question: text, source: 'bubble', parent_session_id: sessionId, parent_concept_id: file.meta.concept_id })
    await this.updateSession(sessionId, (current) => {
      const target = current.messages.find((m) => m.id === messageId)
      if (target) target.queued = [...new Set([...(target.queued ?? []), index])]
    })
    await this.publish(sessionId)
    return item
  }

  /** R-Q-01: ⌘J on selected text in a session. */
  async queueSelection(sessionId: string, text: string): Promise<QueueItem | null> {
    this.notDeleting(sessionId)
    const excerpt = text.trim()
    if (!excerpt) return null
    const file = await this.readSession(sessionId)
    const { item } = await this.queue.add({
      question: excerpt,
      source: 'selection',
      source_ref: { type: 'session', id_or_url: sessionId, excerpt },
      parent_session_id: sessionId,
      parent_concept_id: file.meta.concept_id
    })
    return item
  }

  /** Workspace closing: summarize the visible session, stop timers. */
  async dispose(): Promise<void> {
    // Stop what only serves the screen (replies, ingest, resolving); the compile queue below is still drained.
    for (const c of this.controllers.values()) c.abort()
    for (const id of this.busy) if (!this.controllers.has(id)) this.cancelEarly.add(id)
    this.shutdown.abort()
    this.pipeline.dispose()
    await this.settle()
    if (this.active) await withTrace(() => this.finalize(this.active!)).catch(() => undefined)
    await this.settle().catch(() => undefined)
    this.compiler.flush()
    // R-COMP-09: what is already written is given a little time to land; a model call that is still running after that is stopped.
    await Promise.race([this.compiler.whenIdle(), new Promise((r) => setTimeout(r, COMPILE_DRAIN_MS).unref())])
    this.compiler.dispose()
  }
}

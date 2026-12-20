import { createHash } from 'node:crypto'
import pLimit from 'p-limit'
import type { Config, TaskType } from '../../shared/schema'
import type { CircuitCause, TaskCacheStats } from '../../shared/workspace'
import type { Logger } from '../observability/logger'
import { currentTraceId, newTraceId, withTrace } from '../observability/trace'
import { ProviderError, type HealthResult, type ModelProvider, type ModelRequest, type ModelResult } from './types'

export const TOKEN_WINDOW_MS = 10 * 60 * 1000
export const BACKOFF_BASE_MS = 500

export class RoutingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RoutingError'
  }
}

export class CircuitOpenError extends Error {
  constructor(reason: string) {
    super(`Background tasks are paused: ${reason}`)
    this.name = 'CircuitOpenError'
  }
}

export interface CircuitState {
  open: boolean
  reason?: string
  cause?: CircuitCause
  /** R-PROV-04: the providers whose own background calls are paused (a token-budget pause is not listed here). */
  providers?: { id: string; reason: string; cause: CircuitCause }[]
}

export interface RouterOptions {
  config: Config
  providers: Map<string, ModelProvider>
  logger?: Logger
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  onCircuitChange?: (state: CircuitState) => void
  /** R-PROV-26: what tells this workspace's calls from another's in a shared service's prompt cache (its folder); without it no cache key is sent. */
  cacheScope?: string
  /** R-OBS-08: what an earlier router of the same workspace counted, so changing a setting does not reset the totals. */
  /** The counters of the router this one replaces, shared by reference: a call still on its way through the old router adds to the same numbers. */
  usage?: Map<string, TaskCacheStats>
}

export type RouterRequest = Omit<ModelRequest, 'traceId' | 'taskType' | 'model'>

const isBackground = (task: TaskType) => task !== 'chat_primary'

/** Cached prompt tokens cost roughly a tenth of fresh ones, so they count a tenth against the background budget (R-PROV-05). */
export const CACHE_READ_WEIGHT = 0.1
/** A gateway that counts cached tokens on another basis can report more of them than input tokens: the uncached part is never negative. */
export const budgetWeight = (u: ModelResult['usage']): number => Math.max(0, u.inputTokens - u.cacheReadTokens) + u.cacheReadTokens * CACHE_READ_WEIGHT + u.outputTokens

/** R-PROV-26: calls that share a prefix share a key: the foreground chat on its own, every background task together. */
export function cacheKeyFor(scope: string, task: TaskType): string {
  return `sinter:${createHash('sha256').update(scope).digest('hex').slice(0, 8)}:${isBackground(task) ? 'fast' : 'main'}`
}

/** R-PROV-01..06, R-PROV-11 */
export class ProviderRouter {
  private readonly limit: ReturnType<typeof pLimit>
  /** R-PROV-04: consecutive failed background calls and the pause, per provider. */
  private readonly failures = new Map<string, number>()
  private readonly paused = new Map<string, { reason: string; cause: CircuitCause }>()
  private tokenWindow: { at: number; tokens: number }[] = []
  readonly usage: Map<string, TaskCacheStats>
  /** R-PROV-05: the shared token budget; it pauses every provider's background calls. */
  private budget: { reason: string; cause: CircuitCause } | null = null
  private readonly now: () => number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(private readonly opts: RouterOptions) {
    this.limit = pLimit(opts.config.execution.max_concurrency)
    this.now = opts.now ?? Date.now
    this.usage = opts.usage ?? new Map()
    this.sleep =
      opts.sleep ??
      ((ms, signal) =>
        new Promise((resolve) => {
          // The timer goes away as soon as the wait is cancelled, instead of lingering until it would have fired.
          const timer = setTimeout(done, ms)
          function done() {
            clearTimeout(timer)
            signal?.removeEventListener('abort', done)
            resolve()
          }
          signal?.addEventListener('abort', done, { once: true })
        }))
  }

  /** Whether a route is configured for the task (the optional auditors may not be). */
  hasRoute(task: TaskType): boolean {
    return Boolean(this.opts.config.routing[task])
  }

  /**
   * A view of this router whose calls also stop when `signal` aborts. Used to cancel a whole area of
   * background work (ingest, audit) at shutdown; the view shares this router's configuration and counters.
   */
  withSignal(signal: AbortSignal): ProviderRouter {
    const view = Object.create(this) as ProviderRouter
    view.invoke = (task, req, onChunk) => this.invoke(task, { ...req, signal: req.signal ? AbortSignal.any([req.signal, signal]) : signal }, onChunk)
    return view
  }

  /** The model family declared for a route, or undefined when none was declared. */
  family(task: TaskType): string | undefined {
    return this.opts.config.routing[task]?.family
  }

  /** The model the task routes to, for recording which model produced a result. */
  modelOf(task: TaskType): string | undefined {
    return this.opts.config.routing[task]?.model
  }

  /** R-OBS-08: background calls since this router was created, by task. */
  backgroundUsage(): TaskCacheStats[] {
    return [...this.usage.values()].sort((a, b) => a.task.localeCompare(b.task))
  }

  get circuitState(): CircuitState {
    const providers = [...this.paused].map(([id, p]) => ({ id, ...p }))
    const first = this.budget ?? providers[0]
    return {
      open: !!first,
      ...(first ? { reason: first.reason, cause: first.cause } : {}),
      ...(providers.length ? { providers } : {})
    }
  }

  /** R-PROV-01: resolve the route, failing with a message naming what is missing. */
  route(task: TaskType): { provider: ModelProvider; model: string } {
    const route = this.opts.config.routing[task]
    if (!route) throw new RoutingError(`No route configured for task "${task}" (routing.${task} in config.yaml)`)
    const provider = this.opts.providers.get(route.provider)
    if (!provider) throw new RoutingError(`Route for "${task}" points to unknown provider "${route.provider}"`)
    return { provider, model: route.model }
  }

  invoke(task: TaskType, req: RouterRequest, onChunk?: (delta: string) => void): Promise<ModelResult> {
    return withTrace(async () => {
      const started = this.now()
      const { provider, model } = this.route(task)
      if (isBackground(task)) {
        const stop = this.budget ?? this.paused.get(this.opts.config.routing[task]!.provider)
        if (stop) throw new CircuitOpenError(stop.reason)
      }
      const full: ModelRequest = { ...req, taskType: task, model, traceId: currentTraceId() ?? newTraceId(), ...(req.cacheKey || !this.opts.cacheScope ? {} : { cacheKey: cacheKeyFor(this.opts.cacheScope, task) }) }
      const run = () => this.attempt(this.opts.config.routing[task]!.provider, provider, full, onChunk, this.now() - started)
      // R-PROV-02: only background calls share the concurrency limit.
      return isBackground(task) ? this.limit(run) : run()
    })
  }

  private wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return this.sleep(ms)
    if (signal.aborted) return Promise.resolve()
    return this.sleep(ms, signal)
  }

  private async attempt(providerId: string, provider: ModelProvider, req: ModelRequest, onChunk: ((delta: string) => void) | undefined, queueMs: number): Promise<ModelResult> {
    const { max_retries } = this.opts.config.execution
    for (let attempt = 0; ; attempt++) {
      // A call that waited for a slot (or for its backoff) while the breaker tripped must not go out anyway.
      if (isBackground(req.taskType)) {
        const stop = this.budget ?? this.paused.get(providerId)
        if (stop) throw new CircuitOpenError(stop.reason)
      }
      try {
        // A call that waited in the queue past its cancellation never reaches the provider.
        if (req.signal?.aborted) throw new ProviderError('Request aborted', false)
        const result = await provider.invoke(req, onChunk)
        // R-PROV-04: only a background success says the provider recovered; a chat reply is not what the count was counting.
        if (isBackground(req.taskType)) this.failures.delete(providerId)
        this.logCall(provider, req, attempt, { result }, queueMs)
        if (isBackground(req.taskType)) this.recordTokens(req.taskType, result)
        return result
      } catch (e) {
        const retryable = e instanceof ProviderError ? e.retryable : false
        if (retryable && attempt < max_retries && !req.signal?.aborted) {
          // R-PROV-03: 500, 1000, 2000 … ms. A cancel ends the wait at once; the next turn of the loop then stops on it.
          await this.wait(BACKOFF_BASE_MS * 2 ** attempt, req.signal)
          continue
        }
        this.logCall(provider, req, attempt, { error: e as Error }, queueMs)
        // R-CTX-08: a user cancellation is not a provider failure. R-PROV-04: nor is a failed chat reply — only background calls count.
        if (!req.signal?.aborted && isBackground(req.taskType)) {
          const count = (this.failures.get(providerId) ?? 0) + 1
          this.failures.set(providerId, count)
          const threshold = this.opts.config.execution.circuit_breaker.consecutive_failures
          if (count >= threshold) this.tripProvider(providerId, `${count} consecutive background calls to ${providerId} failed`, { kind: 'failures', count })
        }
        throw e
      }
    }
  }

  /** R-PROV-05: sliding 10-minute window over background token usage. */
  private recordTokens(task: TaskType, result: ModelResult): void {
    const prev = this.usage.get(task) ?? { task, calls: 0, input: 0, cacheRead: 0 }
    this.usage.set(task, { task, calls: prev.calls + 1, input: prev.input + result.usage.inputTokens, cacheRead: prev.cacheRead + result.usage.cacheReadTokens })
    const now = this.now()
    this.tokenWindow = this.tokenWindow.filter((t) => now - t.at < TOKEN_WINDOW_MS)
    this.tokenWindow.push({ at: now, tokens: budgetWeight(result.usage) })
    const total = this.tokenWindow.reduce((s, t) => s + t.tokens, 0)
    const budget = this.opts.config.execution.circuit_breaker.max_tokens_per_10min
    if (total > budget) this.tripBudget(`background token budget exceeded (${total} > ${budget} in 10 min)`, { kind: 'tokens', tokens: total, budget })
  }

  private tripBudget(reason: string, cause: CircuitCause): void {
    if (this.budget) return
    this.budget = { reason, cause }
    this.opts.logger?.log('circuit.tripped', { reason, ...cause })
    this.opts.onCircuitChange?.(this.circuitState)
  }

  private tripProvider(id: string, reason: string, cause: CircuitCause): void {
    if (this.paused.has(id)) return
    this.paused.set(id, { reason, cause })
    this.opts.logger?.log('circuit.tripped', { reason, provider: id, ...cause })
    this.opts.onCircuitChange?.(this.circuitState)
  }

  /** R-PROV-06: manual resume clears the counters — of one provider, or (no id) of everything including the token window. */
  resume(providerId?: string): void {
    const was = this.circuitState.open
    if (providerId) {
      this.failures.delete(providerId)
      this.paused.delete(providerId)
    } else {
      this.failures.clear()
      this.paused.clear()
      this.tokenWindow = []
      this.budget = null
    }
    if (!was) return
    // Resuming one provider while the shared budget breaker is still open is not a resume of the circuit.
    if (!this.circuitState.open) this.opts.logger?.log('circuit.resumed', providerId ? { provider: providerId } : {}, { actor: 'user' })
    this.opts.onCircuitChange?.(this.circuitState)
  }

  /** R-PROV-11 / R-PROV-16 */
  private logCall(provider: ModelProvider, req: ModelRequest, retries: number, outcome: { result?: ModelResult; error?: Error }, queueMs: number): void {
    const full = this.opts.config.observability.log_full_prompts
    const u = outcome.result?.usage
    const t = outcome.result?.timings
    const ms = (value: number | null | undefined) => (typeof value === 'number' ? Math.round(value) : null)
    this.opts.logger?.log('llm.call', {
      task_type: req.taskType,
      provider: provider.id,
      model: req.model,
      retries,
      ok: Boolean(outcome.result),
      ...(u
        ? {
            ttft_ms: Math.round(u.ttftMs),
            duration_ms: Math.round(u.durationMs),
            usage: { input_tokens: u.inputTokens, output_tokens: u.outputTokens, cache_read_tokens: u.cacheReadTokens, cache_creation_tokens: u.cacheCreationTokens }
          }
        : {}),
      // R-PROV-16: every stage is logged; measurements that did not happen are null.
      timings_ms: {
        queue: ms(queueMs),
        spawn: ms(t?.spawnMs),
        handshake: ms(t?.handshakeMs),
        first_text: ms(t?.firstTextMs),
        complete: ms(t?.completeMs),
        exit: ms(t?.exitMs)
      },
      ...(outcome.error ? { error: outcome.error.message } : {}),
      ...(full ? { full_prompt: { system: req.systemPrompt, messages: req.messages }, raw_output: outcome.result?.text } : {})
    })
  }

  async healthCheckAll(): Promise<Map<string, HealthResult>> {
    const entries = await Promise.all(
      [...this.opts.providers.values()].map(async (p) => [p.id, await p.healthCheck().catch((e) => ({ ok: false, detail: String(e) }))] as const)
    )
    return new Map(entries)
  }
}

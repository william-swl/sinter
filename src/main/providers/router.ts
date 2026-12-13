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
}

export interface RouterOptions {
  config: Config
  providers: Map<string, ModelProvider>
  logger?: Logger
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  onCircuitChange?: (state: CircuitState) => void
}

export type RouterRequest = Omit<ModelRequest, 'traceId' | 'taskType' | 'model'>

const isBackground = (task: TaskType) => task !== 'chat_primary'

/** Cached prompt tokens cost roughly a tenth of fresh ones, so they count a tenth against the background budget (R-PROV-05). */
export const CACHE_READ_WEIGHT = 0.1
export const budgetWeight = (u: ModelResult['usage']): number => u.inputTokens - u.cacheReadTokens + u.cacheReadTokens * CACHE_READ_WEIGHT + u.outputTokens

/** R-PROV-01..06, R-PROV-11 */
export class ProviderRouter {
  private readonly limit: ReturnType<typeof pLimit>
  private failures = 0
  private tokenWindow: { at: number; tokens: number }[] = []
  private readonly usage = new Map<string, TaskCacheStats>()
  private circuit: CircuitState = { open: false }
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly opts: RouterOptions) {
    this.limit = pLimit(opts.config.execution.max_concurrency)
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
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
    return this.circuit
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
      if (isBackground(task) && this.circuit.open) throw new CircuitOpenError(this.circuit.reason ?? 'circuit breaker tripped')
      const full: ModelRequest = { ...req, taskType: task, model, traceId: currentTraceId() ?? newTraceId() }
      const run = () => this.attempt(provider, full, onChunk, this.now() - started)
      // R-PROV-02: only background calls share the concurrency limit.
      return isBackground(task) ? this.limit(run) : run()
    })
  }

  private async attempt(provider: ModelProvider, req: ModelRequest, onChunk: ((delta: string) => void) | undefined, queueMs: number): Promise<ModelResult> {
    const { max_retries } = this.opts.config.execution
    for (let attempt = 0; ; attempt++) {
      try {
        // A call that waited in the queue past its cancellation never reaches the provider.
        if (req.signal?.aborted) throw new ProviderError('Request aborted', false)
        const result = await provider.invoke(req, onChunk)
        this.failures = 0
        this.logCall(provider, req, attempt, { result }, queueMs)
        if (isBackground(req.taskType)) this.recordTokens(req.taskType, result)
        return result
      } catch (e) {
        const retryable = e instanceof ProviderError ? e.retryable : false
        if (retryable && attempt < max_retries) {
          // R-PROV-03: 500, 1000, 2000 … ms
          await this.sleep(BACKOFF_BASE_MS * 2 ** attempt)
          continue
        }
        this.logCall(provider, req, attempt, { error: e as Error }, queueMs)
        // R-CTX-08: a user cancellation is not a provider failure and must not trip the circuit.
        if (!req.signal?.aborted) {
          this.failures++
          const threshold = this.opts.config.execution.circuit_breaker.consecutive_failures
          if (this.failures >= threshold) this.trip(`${this.failures} consecutive model calls failed`, { kind: 'failures', count: this.failures })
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
    if (total > budget) this.trip(`background token budget exceeded (${total} > ${budget} in 10 min)`, { kind: 'tokens', tokens: total, budget })
  }

  private trip(reason: string, cause: CircuitCause): void {
    if (this.circuit.open) return
    this.circuit = { open: true, reason, cause }
    this.opts.logger?.log('circuit.tripped', { reason, ...cause })
    this.opts.onCircuitChange?.(this.circuit)
  }

  /** R-PROV-06: manual resume clears the counters. */
  resume(): void {
    this.failures = 0
    this.tokenWindow = []
    if (!this.circuit.open) return
    this.circuit = { open: false }
    this.opts.logger?.log('circuit.resumed', {}, { actor: 'user' })
    this.opts.onCircuitChange?.(this.circuit)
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

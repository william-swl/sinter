import type { TaskType } from '../../shared/schema'
import type { HealthProblem } from '../../shared/workspace'

/** roadmap §5 */
export type ContentBlock = { type: 'text'; text: string } | { type: 'image'; mediaType: string; dataBase64: string }

export interface ModelMessage {
  role: 'user' | 'assistant'
  content: string | ContentBlock[]
}

export interface ModelRequest {
  traceId: string
  taskType: TaskType
  model: string
  systemPrompt: string
  messages: ModelMessage[]
  jsonSchema?: Record<string, unknown>
  /**
   * R-PROV-25: how `systemPrompt` splits into parts that change at different rates, for providers that can cache a prefix.
   * The parts joined are the system prompt; providers that do not use them read `systemPrompt` as before.
   */
  systemBlocks?: { text: string; cache?: boolean }[]
  /** R-PROV-25: the first user message begins with exactly this text, which stays the same across calls (a passage, a catalog); the rest of the message is what changes. */
  stableContext?: string
  /** R-PROV-26: a short stable name for the group of calls that share a prefix, sent to OpenAI-compatible services as `prompt_cache_key`. */
  cacheKey?: string
  stream?: boolean
  signal?: AbortSignal
}

/** R-PROV-14: inputTokens counts every prompt token, cached ones included. */
export interface ModelUsageMetrics {
  ttftMs: number
  durationMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
}

/** R-PROV-16: stage timings in milliseconds, measured from the provider request start. Missing values are null. */
export interface ModelTimings {
  spawnMs: number | null
  handshakeMs: number | null
  firstTextMs: number | null
  completeMs: number | null
  exitMs: number | null
}

export interface ModelResult {
  text: string
  usage: ModelUsageMetrics
  timings?: Partial<ModelTimings>
  rawResponseMeta?: Record<string, unknown>
}

export interface HealthResult {
  ok: boolean
  /** English detail for logs and tooltips. */
  detail?: string
  /** R-PROV-23: the model ids the service lists, when it was asked. */
  models?: string[]
  /** Structured failure the renderer localizes. */
  problem?: HealthProblem
}

export interface ModelProvider {
  readonly id: string
  readonly type: 'cli' | 'gateway' | 'api_key'
  healthCheck(): Promise<HealthResult>
  invoke(req: ModelRequest, onChunk?: (delta: string) => void): Promise<ModelResult>
}

/** R-PROV-03: `retryable` decides whether the router retries. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    readonly problem?: HealthProblem
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

/** HTTP status → retryable per R-PROV-03. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500
}

export function textOf(content: ModelMessage['content']): string {
  return typeof content === 'string' ? content : content.map((b) => (b.type === 'text' ? b.text : '')).join('')
}

export function hasImages(messages: ModelMessage[]): boolean {
  return messages.some((m) => typeof m.content !== 'string' && m.content.some((b) => b.type === 'image'))
}

/** Clock used to measure TTFT and duration. */
export interface Clock {
  now(): number
}
export const systemClock: Clock = { now: () => performance.now() }

/** R-PROV-14 */
export function cacheHitRate(usage: Pick<ModelUsageMetrics, 'inputTokens' | 'cacheReadTokens'>): number {
  return usage.inputTokens > 0 ? usage.cacheReadTokens / usage.inputTokens : 0
}

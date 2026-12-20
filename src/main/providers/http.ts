import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { schemaInstruction } from '../learning/structured'
import { isRetryableStatus, ProviderError, systemClock, type Clock, type ContentBlock, type ModelProvider, type ModelRequest, type ModelResult } from './types'

/** R-PROV-12: one HTTP adapter for both `gateway` (no key) and `api_key` providers. */

export interface HttpProviderOptions {
  id: string
  type: 'gateway' | 'api_key'
  protocol: 'openai_compatible' | 'anthropic'
  baseURL?: string
  /** For `api_key`: resolves the key from the merged environment; undefined means missing. */
  apiKey?: () => Promise<string | undefined>
  apiKeyEnv?: string
  clock?: Clock
  maxTokens?: number
}

/** Map SDK / network failures onto ProviderError (R-PROV-03). */
export function toProviderError(e: unknown, baseURL?: string): ProviderError {
  if (e instanceof ProviderError) return e
  const err = e as { status?: number; message?: string; name?: string }
  if (err.name === 'AbortError' || err.name === 'APIUserAbortError') return new ProviderError('Request aborted', false)
  if (typeof err.status === 'number')
    return new ProviderError(`HTTP ${err.status}: ${err.message ?? ''}`.trim(), isRetryableStatus(err.status), err.status, { kind: 'http_status', status: err.status })
  // fetch wraps the socket error a few levels deep: APIConnectionError → TypeError → SystemError.
  let code: string | undefined
  for (let c = (e as { cause?: unknown }).cause, depth = 0; c && depth < 4 && !code; c = (c as { cause?: unknown }).cause, depth++) {
    code = (c as { code?: string }).code
  }
  const where = baseURL ? ` ${baseURL}` : ''
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ECONNRESET')
    return new ProviderError(`Cannot reach${where} (${code === 'ECONNREFUSED' ? 'connection refused' : code})`, true, undefined, { kind: 'unreachable', url: baseURL ?? '' })
  return new ProviderError(`Network error${where}: ${err.message ?? String(e)}`, true, undefined, { kind: 'other', message: err.message ?? String(e) })
}

/** R-PROV-12: which optional request fields a gateway's 400 message complains about. */
export function unsupportedFeatures(message: string): { usage: boolean; schema: boolean; cacheKey: boolean } {
  return { usage: /stream_options|include_usage/i.test(message), schema: /response_format|json_schema|json schema/i.test(message), cacheKey: /prompt_cache_key/i.test(message) }
}

function openaiContent(content: string | ContentBlock[]): OpenAI.Chat.ChatCompletionContentPart[] | string {
  if (typeof content === 'string') return content
  return content.map((b) =>
    b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image_url', image_url: { url: `data:${b.mediaType};base64,${b.dataBase64}` } }
  )
}

function anthropicContent(content: string | ContentBlock[]): Anthropic.MessageParam['content'] {
  if (typeof content === 'string') return content
  // An empty text block is refused by the API, and more so when it carries a cache mark.
  return content
    .filter((b) => b.type !== 'text' || b.text)
    .map((b) =>
      b.type === 'text'
        ? { type: 'text' as const, text: b.text }
        : { type: 'image' as const, source: { type: 'base64' as const, media_type: b.mediaType as 'image/png', data: b.dataBase64 } }
    )
}

const HEALTH_TIMEOUT_MS = 8000

const EPHEMERAL = { type: 'ephemeral' as const }
/** Anthropic allows four cache breakpoints in one request. */
const MAX_BREAKPOINTS = 4
/** R-PROV-25: below about 1,024 tokens a cached prefix costs the write premium and is never read back. */
export const MIN_STABLE_CONTEXT_CHARS = 3000

/**
 * R-PROV-14: Anthropic prompt caching is opt-in. The system prompt is one cached block, and in a
 * multi-turn conversation the last block of the previous turn's message ends a second cached prefix.
 */
export function anthropicRequestParts(req: Pick<ModelRequest, 'systemPrompt' | 'systemBlocks' | 'stableContext' | 'messages' | 'jsonSchema'>): {
  system?: Anthropic.TextBlockParam[]
  messages: Anthropic.MessageParam[]
} {
  const suffix = req.jsonSchema ? schemaInstruction(req.jsonSchema) : ''
  const first = req.messages[0]
  const stable = !!req.stableContext && req.stableContext.length >= MIN_STABLE_CONTEXT_CHARS && typeof first?.content === 'string' && first.content.startsWith(req.stableContext) ? req.stableContext : null
  const history = req.messages.length >= 2
  // R-PROV-25: the system layers share what the history and the stable prefix leave of the four breakpoints; the earliest layers are kept.
  const room = Math.max(0, MAX_BREAKPOINTS - (history ? 1 : 0) - (stable ? 1 : 0))
  const layered = req.systemBlocks?.length && req.systemBlocks.map((b) => b.text).join('') === req.systemPrompt
  let system: Anthropic.TextBlockParam[] = []
  if (layered) {
    let left = room
    system = req.systemBlocks!.filter((b) => b.text).map((b) => ({ type: 'text' as const, text: b.text, ...(b.cache && left-- > 0 ? { cache_control: EPHEMERAL } : {}) }))
    if (suffix) system.push({ type: 'text', text: suffix })
  } else {
    const text = `${req.systemPrompt}${suffix}`
    if (text) system = [{ type: 'text', text, ...(room > 0 ? { cache_control: EPHEMERAL } : {}) }]
  }
  const messages = req.messages.map((m, i): Anthropic.MessageParam => {
    let blocks = anthropicContent(m.content)
    if (i === 0 && stable && typeof m.content === 'string') {
      const rest = m.content.slice(stable.length)
      blocks = [{ type: 'text', text: stable, cache_control: EPHEMERAL }, ...(rest ? [{ type: 'text' as const, text: rest }] : [])]
    }
    if (i !== req.messages.length - 2 || !blocks.length) return { role: m.role, content: blocks }
    const list = typeof blocks === 'string' ? [{ type: 'text' as const, text: blocks }] : [...blocks]
    const last = list[list.length - 1]!
    // The block that already ends the stable prefix is not marked twice.
    list[list.length - 1] = ('cache_control' in last && last.cache_control ? last : { ...last, cache_control: EPHEMERAL }) as (typeof list)[number]
    return { role: m.role, content: list }
  })
  return { ...(system.length ? { system } : {}), messages }
}

export function createHttpProvider(opts: HttpProviderOptions): ModelProvider {
  const clock = opts.clock ?? systemClock

  async function key(): Promise<string> {
    if (opts.type === 'gateway') return (await opts.apiKey?.()) ?? 'sk-local-gateway'
    const value = await opts.apiKey?.()
    if (!value) {
      const message = opts.apiKeyEnv ? `Environment variable ${opts.apiKeyEnv} is missing` : 'No API key is saved for this provider (add one in Settings)'
      throw new ProviderError(message, false, undefined, { kind: 'key_missing', env: opts.apiKeyEnv ?? '' })
    }
    return value
  }

  // One client per key, so connections are reused between calls; a changed key builds a new one.
  let openaiClient: { key: string; client: OpenAI } | null = null
  let anthropicClient: { key: string; client: Anthropic } | null = null
  const openai = async () => {
    const k = await key()
    if (openaiClient?.key !== k) openaiClient = { key: k, client: new OpenAI({ apiKey: k, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}), maxRetries: 0 }) }
    return openaiClient.client
  }
  const anthropic = async () => {
    const k = await key()
    if (anthropicClient?.key !== k) anthropicClient = { key: k, client: new Anthropic({ apiKey: k, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}), maxRetries: 0 }) }
    return anthropicClient.client
  }
  // R-PROV-12: what this gateway has said, in a 400 that names it, it does not understand. Each is remembered on its own.
  const unsupported = { usage: false, schema: false, cacheKey: false }

  return {
    id: opts.id,
    type: opts.type,

    async healthCheck() {
      const signal = AbortSignal.timeout(HEALTH_TIMEOUT_MS)
      try {
        // R-PROV-07: a key that is present is not a key that works — both kinds ask the service for its models, briefly.
        if (opts.type === 'api_key') await key()
        const page = opts.protocol === 'openai_compatible' ? await (await openai()).models.list({ signal }) : await (await anthropic()).models.list({}, { signal })
        const models = [...new Set(page.data.map((m) => m.id))].sort()
        const count = models.length
        return { ok: true, models, detail: opts.type === 'api_key' ? `${opts.apiKeyEnv ? `key from ${opts.apiKeyEnv}` : 'saved key'} · ${count} models` : `${count} models` }
      } catch (e) {
        // The SDKs wrap the timeout's abort in their own errors, so the signal itself is asked as well.
        const name = (e as { name?: string }).name
        if (signal.aborted || name === 'TimeoutError' || name === 'AbortError' || e instanceof OpenAI.APIConnectionTimeoutError || e instanceof Anthropic.APIConnectionTimeoutError || e instanceof OpenAI.APIUserAbortError || e instanceof Anthropic.APIUserAbortError) {
          const message = `No answer within ${HEALTH_TIMEOUT_MS / 1000} s${opts.baseURL ? ` from ${opts.baseURL}` : ''}`
          return { ok: false, detail: message, problem: { kind: 'other', message } }
        }
        const err = toProviderError(e, opts.baseURL)
        return { ok: false, detail: err.message, problem: err.problem ?? { kind: 'other', message: err.message } }
      }
    },

    async invoke(req, onChunk): Promise<ModelResult> {
      const started = clock.now()
      let ttft = 0
      const emit = (delta: string) => {
        if (!delta) return
        if (!ttft) ttft = clock.now() - started
        onChunk?.(delta)
      }
      try {
        if (opts.protocol === 'openai_compatible') {
          const client = await openai()
          const create = (plain: { usage: boolean; schema: boolean; cacheKey: boolean }) => client.chat.completions.create(
            {
              model: req.model,
              stream: true,
              ...(plain.usage ? {} : { stream_options: { include_usage: true } }),
              // R-PROV-26: a service that does not know the field is told so in a 400, and is not sent it again.
              ...(req.cacheKey && !plain.cacheKey ? { prompt_cache_key: req.cacheKey } : {}),
              messages: [
                ...(req.systemPrompt || (plain.schema && req.jsonSchema)
                  ? [{ role: 'system' as const, content: `${req.systemPrompt}${plain.schema && req.jsonSchema ? schemaInstruction(req.jsonSchema) : ''}` }]
                  : []),
                ...req.messages.map((m) =>
                  m.role === 'user'
                    ? { role: 'user' as const, content: openaiContent(m.content) }
                    : { role: 'assistant' as const, content: typeof m.content === 'string' ? m.content : m.content.map((b) => (b.type === 'text' ? b.text : '')).join('') }
                )
              ],
              ...(req.jsonSchema && !plain.schema ? { response_format: { type: 'json_schema' as const, json_schema: { name: 'output', schema: req.jsonSchema, strict: false } } } : {})
            },
            req.signal ? { signal: req.signal } : {}
          )
          let stream
          // A gateway may reject the optional fields one at a time, so up to three corrections are made.
          for (let attempt = 0; ; attempt++) {
            // What this attempt is sent with is fixed first: another call may learn a limit meanwhile, and the answer must be read against what was actually sent.
            const sent = { ...unsupported }
            try {
              stream = await create(sent)
              break
            } catch (e) {
              // Only a 400 that names stream_options or response_format / json_schema is about them; any other 400
              // (context too long, wrong model, content filter) is a real answer and is raised as it is.
              const named = (e as { status?: number }).status === 400 ? unsupportedFeatures((e as { message?: string }).message ?? '') : { usage: false, schema: false, cacheKey: false }
              const next = { usage: sent.usage || named.usage, schema: sent.schema || (named.schema && !!req.jsonSchema), cacheKey: sent.cacheKey || (named.cacheKey && !!req.cacheKey) }
              if (attempt >= 3 || (next.usage === sent.usage && next.schema === sent.schema && next.cacheKey === sent.cacheKey)) throw e
              unsupported.usage ||= next.usage
              unsupported.schema ||= next.schema
              unsupported.cacheKey ||= next.cacheKey
            }
          }
          let text = ''
          let usage = { prompt_tokens: 0, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } } as OpenAI.CompletionUsage
          for await (const chunk of stream) {
            // A closing frame that carries only the usage (or a keep-alive) has no choices.
            const delta = chunk.choices?.[0]?.delta?.content ?? ''
            text += delta
            if (delta) emit(delta)
            if (chunk.usage) usage = chunk.usage
          }
          return {
            text,
            usage: {
              ttftMs: ttft,
              durationMs: clock.now() - started,
              inputTokens: usage.prompt_tokens,
              outputTokens: usage.completion_tokens,
              cacheReadTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
              cacheCreationTokens: 0
            }
          }
        }

        const stream = (await anthropic()).messages.stream(
          {
            model: req.model,
            max_tokens: opts.maxTokens ?? 8192,
            ...anthropicRequestParts(req)
          },
          req.signal ? { signal: req.signal } : {}
        )
        stream.on('text', (delta) => emit(delta))
        const message = await stream.finalMessage()
        const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
        return {
          text,
          usage: {
            ttftMs: ttft,
            durationMs: clock.now() - started,
            // R-PROV-14: inputTokens includes cached prompt tokens.
            inputTokens: message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0),
            outputTokens: message.usage.output_tokens,
            cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
            cacheCreationTokens: message.usage.cache_creation_input_tokens ?? 0
          }
        }
      } catch (e) {
        throw toProviderError(e, opts.baseURL)
      }
    }
  }
}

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

function openaiContent(content: string | ContentBlock[]): OpenAI.Chat.ChatCompletionContentPart[] | string {
  if (typeof content === 'string') return content
  return content.map((b) =>
    b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image_url', image_url: { url: `data:${b.mediaType};base64,${b.dataBase64}` } }
  )
}

function anthropicContent(content: string | ContentBlock[]): Anthropic.MessageParam['content'] {
  if (typeof content === 'string') return content
  return content.map((b) =>
    b.type === 'text'
      ? { type: 'text' as const, text: b.text }
      : { type: 'image' as const, source: { type: 'base64' as const, media_type: b.mediaType as 'image/png', data: b.dataBase64 } }
  )
}

const EPHEMERAL = { type: 'ephemeral' as const }

/**
 * R-PROV-14: Anthropic prompt caching is opt-in. The system prompt is one cached block, and in a
 * multi-turn conversation the last block of the previous turn's message ends a second cached prefix.
 */
export function anthropicRequestParts(req: Pick<ModelRequest, 'systemPrompt' | 'messages' | 'jsonSchema'>): {
  system?: Anthropic.TextBlockParam[]
  messages: Anthropic.MessageParam[]
} {
  const text = `${req.systemPrompt}${req.jsonSchema ? schemaInstruction(req.jsonSchema) : ''}`
  const messages = req.messages.map((m, i): Anthropic.MessageParam => {
    const blocks = anthropicContent(m.content)
    if (i !== req.messages.length - 2 || !blocks.length) return { role: m.role, content: blocks }
    const list = typeof blocks === 'string' ? [{ type: 'text' as const, text: blocks }] : [...blocks]
    const last = list[list.length - 1]!
    list[list.length - 1] = { ...last, cache_control: EPHEMERAL } as (typeof list)[number]
    return { role: m.role, content: list }
  })
  return { ...(text ? { system: [{ type: 'text', text, cache_control: EPHEMERAL }] } : {}), messages }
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
  // R-PROV-12: set once a gateway has rejected `stream_options` / `json_schema` with a 400, then stays plain.
  let plainChat = false

  return {
    id: opts.id,
    type: opts.type,

    async healthCheck() {
      try {
        if (opts.type === 'api_key') {
          await key()
          return { ok: true, detail: opts.apiKeyEnv ? `key from ${opts.apiKeyEnv}` : 'saved key' }
        }
        const page = opts.protocol === 'openai_compatible' ? await (await openai()).models.list() : await (await anthropic()).models.list()
        const count = page.data.length
        return { ok: true, detail: `${count} models` }
      } catch (e) {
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
          const create = (plain: boolean) => client.chat.completions.create(
            {
              model: req.model,
              stream: true,
              ...(plain ? {} : { stream_options: { include_usage: true } }),
              messages: [
                ...(req.systemPrompt || (plain && req.jsonSchema)
                  ? [{ role: 'system' as const, content: `${req.systemPrompt}${plain && req.jsonSchema ? schemaInstruction(req.jsonSchema) : ''}` }]
                  : []),
                ...req.messages.map((m) =>
                  m.role === 'user'
                    ? { role: 'user' as const, content: openaiContent(m.content) }
                    : { role: 'assistant' as const, content: typeof m.content === 'string' ? m.content : m.content.map((b) => (b.type === 'text' ? b.text : '')).join('') }
                )
              ],
              ...(req.jsonSchema && !plain ? { response_format: { type: 'json_schema' as const, json_schema: { name: 'output', schema: req.jsonSchema, strict: false } } } : {})
            },
            req.signal ? { signal: req.signal } : {}
          )
          let stream
          try {
            stream = await create(plainChat)
          } catch (e) {
            if (plainChat || (e as { status?: number }).status !== 400) throw e
            plainChat = true
            stream = await create(true)
          }
          let text = ''
          let usage = { prompt_tokens: 0, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } } as OpenAI.CompletionUsage
          for await (const chunk of stream) {
            const delta = chunk.choices[0]?.delta?.content ?? ''
            text += delta
            emit(delta)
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

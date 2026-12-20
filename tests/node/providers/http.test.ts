// @vitest-environment node
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { anthropicRequestParts, createHttpProvider, toProviderError } from '../../../src/main/providers/http'
import { ProviderError, type ModelRequest } from '../../../src/main/providers/types'

let server: Server
let base: string
let lastBody: Record<string, unknown> = {}
let lastHeaders: IncomingMessage['headers'] = {}
let nextStatus = 200
let rejectModern = false
let rejectMessage = 'Unrecognized request arguments: stream_options, response_format'
let longPromptMode = false
let oneAtATime = false
let rejectCacheKey = false
let hits = 0

const sse = (res: ServerResponse, events: string[]) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const e of events) res.write(e)
  res.end()
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c)).on('end', () => {
      lastBody = body ? JSON.parse(body) : {}
      lastHeaders = req.headers
      hits++
      if (longPromptMode) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'This model maximum context length is 8192 tokens' } }))
        return
      }
      if (rejectCacheKey && 'prompt_cache_key' in lastBody) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: prompt_cache_key' } }))
        return
      }
      if (oneAtATime && ('stream_options' in lastBody || 'response_format' in lastBody)) {
        const field = 'stream_options' in lastBody ? 'stream_options' : 'response_format'
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `Unrecognized request argument supplied: ${field}` } }))
        return
      }
      if (rejectModern && ((/stream_options/.test(rejectMessage) && 'stream_options' in lastBody) || (/response_format/.test(rejectMessage) && 'response_format' in lastBody))) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: rejectMessage } }))
        return
      }
      if (nextStatus !== 200) {
        res.writeHead(nextStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'nope' } }))
        return
      }
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'a', object: 'model' }, { id: 'b', object: 'model' }], has_more: false }))
        return
      }
      if (req.url?.endsWith('/chat/completions')) {
        const chunk = (o: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', ...o })}\n\n`
        sse(res, [
          chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Hel' }, finish_reason: null }] }),
          chunk({ choices: [{ index: 0, delta: { content: 'lo' }, finish_reason: 'stop' }] }),
          chunk({ usage: null }),
          chunk({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 2, total_tokens: 42, prompt_tokens_details: { cached_tokens: 32 } } }),
          'data: [DONE]\n\n'
        ])
        return
      }
      if (req.url?.endsWith('/messages')) {
        const ev = (type: string, o: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`
        sse(res, [
          ev('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 30, output_tokens: 1, cache_read_input_tokens: 25, cache_creation_input_tokens: 5 } } }),
          ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
          ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Bon' } }),
          ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'jour' } }),
          ev('content_block_stop', { index: 0 }),
          ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }),
          ev('message_stop', {})
        ])
        return
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

const req: ModelRequest = { traceId: 't', taskType: 'queue_resolver', model: 'm', systemPrompt: 'sys', messages: [{ role: 'user', content: 'Hi' }] }

describe('HTTP providers', () => {
  it('[R-PROV-12] OpenAI-compatible gateway: streams text and maps usage incl. cached tokens', async () => {
    nextStatus = 200
    const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
    const chunks: string[] = []
    const r = await p.invoke(req, (d) => chunks.push(d))
    expect(chunks).toEqual(['Hel', 'lo'])
    expect(r.text).toBe('Hello')
    expect(r.usage).toMatchObject({ inputTokens: 40, outputTokens: 2, cacheReadTokens: 32, cacheCreationTokens: 0 })
    expect(lastBody).toMatchObject({ model: 'm', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Hi' }] })
  })

  it('[R-PROV-12] Anthropic protocol with an API key from the environment', async () => {
    nextStatus = 200
    const p = createHttpProvider({ id: 'api', type: 'api_key', protocol: 'anthropic', baseURL: base, apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: async () => 'sk-ant-test' })
    const r = await p.invoke(req)
    expect(r.text).toBe('Bonjour')
    expect(r.usage).toMatchObject({ inputTokens: 60, outputTokens: 3, cacheReadTokens: 25, cacheCreationTokens: 5 })
    expect(lastHeaders['x-api-key'] ?? lastHeaders['authorization']).toMatch(/sk-ant-test/)
    expect(lastBody).toMatchObject({ system: [{ type: 'text', text: 'sys' }], model: 'm', stream: true })
  })

  it('[R-PROV-12] Anthropic requests mark the system prompt and the previous turn as cache breakpoints', async () => {
    const one = anthropicRequestParts(req)
    expect(one.system).toEqual([{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }])
    expect(one.messages).toEqual([{ role: 'user', content: 'Hi' }])
    const multi = anthropicRequestParts({
      ...req,
      messages: [
        { role: 'user', content: 'Q1' },
        { role: 'assistant', content: 'A1' },
        { role: 'user', content: 'Q2' }
      ]
    })
    expect(multi.messages).toEqual([
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: [{ type: 'text', text: 'A1', cache_control: { type: 'ephemeral' } }] },
      { role: 'user', content: 'Q2' }
    ])
    expect(anthropicRequestParts({ ...req, systemPrompt: '' }).system).toBeUndefined()
    nextStatus = 200
    await createHttpProvider({ id: 'api', type: 'api_key', protocol: 'anthropic', baseURL: base, apiKeyEnv: 'K', apiKey: async () => 'sk-ant-test' }).invoke(req)
    expect(lastBody).toMatchObject({ system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }] })
  })

  it('[R-PROV-25] system layers carry their own breakpoints; the stable prefix of the first message is cached only when it is long enough; four breakpoints at most', () => {
    const base = { ...req, systemPrompt: 'AB', systemBlocks: [{ text: 'A', cache: true }, { text: 'B', cache: true }] }
    const layered = anthropicRequestParts(base)
    expect(layered.system).toEqual([
      { type: 'text', text: 'A', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'B', cache_control: { type: 'ephemeral' } }
    ])
    // Blocks that do not add up to the system prompt are not trusted: it is one cached block as before.
    expect(anthropicRequestParts({ ...base, systemPrompt: 'other' }).system).toEqual([{ type: 'text', text: 'other', cache_control: { type: 'ephemeral' } }])
    // A schema instruction follows the layers and is not itself cached.
    expect(anthropicRequestParts({ ...base, jsonSchema: { type: 'object' } }).system!.at(-1)!).not.toHaveProperty('cache_control')
    const stable = 'S'.repeat(3000)
    const split = anthropicRequestParts({ ...req, stableContext: stable, messages: [{ role: 'user', content: `${stable}question` }] })
    expect(split.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: stable, cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'question' }] }])
    // Too short, or not the start of the message: nothing changes.
    expect(anthropicRequestParts({ ...req, stableContext: 'short', messages: [{ role: 'user', content: 'shortquestion' }] }).messages).toEqual([{ role: 'user', content: 'shortquestion' }])
    expect(anthropicRequestParts({ ...req, stableContext: stable, messages: [{ role: 'user', content: 'x' + stable }] }).messages[0]!.content).toBe('x' + stable)
    // With history and a stable prefix, three layers cannot all keep a breakpoint: the earliest two remain.
    const crowded = anthropicRequestParts({
      ...req,
      systemPrompt: 'ABC',
      systemBlocks: [{ text: 'A', cache: true }, { text: 'B', cache: true }, { text: 'C', cache: true }],
      stableContext: stable,
      messages: [{ role: 'user', content: `${stable}q1` }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'q2' }]
    })
    const marks = JSON.stringify(crowded).match(/cache_control/g)!.length
    expect(marks).toBeLessThanOrEqual(4)
    expect(crowded.system!.filter((b) => 'cache_control' in b)).toHaveLength(2)
  })

  it('[R-PROV-26] OpenAI-compatible calls carry prompt_cache_key; a 400 that names it turns it off for that provider after one retry', async () => {
    nextStatus = 200
    const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
    await p.invoke({ ...req, cacheKey: 'sinter:abcd1234:fast' })
    expect(lastBody).toMatchObject({ prompt_cache_key: 'sinter:abcd1234:fast' })
    await p.invoke(req)
    expect(lastBody).not.toHaveProperty('prompt_cache_key')
    rejectCacheKey = true
    try {
      hits = 0
      expect((await p.invoke({ ...req, cacheKey: 'k' })).text).toBe('Hello')
      expect(hits).toBe(2)
      expect(lastBody).not.toHaveProperty('prompt_cache_key')
      await p.invoke({ ...req, cacheKey: 'k' })
      expect(hits).toBe(3)
      // Another 400 is not about the key and is raised as it is.
      longPromptMode = true
      const other = createHttpProvider({ id: 'gw2', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
      await expect(other.invoke({ ...req, cacheKey: 'k' })).rejects.toMatchObject({ status: 400 })
    } finally {
      rejectCacheKey = false
      longPromptMode = false
    }
  })

  it('[R-PROV-26] a 400 is read against what that attempt sent: a limit another call learned meanwhile does not turn the answer into a failure', async () => {
    const seen: boolean[] = []
    let first = true
    const slow = createServer((rq, rs) => {
      let body = ''
      rq.on('data', (c) => (body += c)).on('end', () => {
        const has = 'stream_options' in JSON.parse(body)
        seen.push(has)
        if (has) {
          const answer = () => rs.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: stream_options' } }))
          // The first call's refusal arrives late, after the second call has already learned the limit.
          if (first) return void ((first = false), setTimeout(answer, 150))
          return answer()
        }
        const chunk = (o: object) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', ...o })}\n\n`
        sse(rs, [chunk({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n'])
      })
    })
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', () => r()))
    try {
      const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `http://127.0.0.1:${(slow.address() as AddressInfo).port}/v1` })
      const a = p.invoke(req)
      await new Promise((r) => setTimeout(r, 30))
      const b = p.invoke(req)
      expect((await Promise.all([a, b])).map((r) => r.text)).toEqual(['ok', 'ok'])
    } finally {
      await new Promise<void>((r) => slow.close(() => r()))
    }
  })

  it('[R-PROV-25] empty text blocks are dropped before a cache mark could land on one', () => {
    const parts = anthropicRequestParts({
      ...req,
      messages: [
        { role: 'user', content: 'Q1' },
        { role: 'assistant', content: [{ type: 'text', text: 'A1' }, { type: 'text', text: '' }] },
        { role: 'user', content: 'Q2' }
      ]
    })
    expect(parts.messages[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'A1', cache_control: { type: 'ephemeral' } }] })
  })

  it('[R-PROV-23] a health check lists the model ids, de-duplicated and sorted', async () => {
    nextStatus = 200
    const result = await createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` }).healthCheck()
    expect(result).toMatchObject({ ok: true, models: ['a', 'b'] })
  })

  it('[R-PROV-12] a gateway that rejects stream_options / json_schema with 400 is retried plain once, and stays plain', async () => {
    nextStatus = 200
    rejectModern = true
    try {
      const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
      const schemaReq: ModelRequest = { ...req, jsonSchema: { type: 'object', properties: { a: { type: 'string' } } } }
      hits = 0
      expect((await p.invoke(schemaReq)).text).toBe('Hello')
      expect(hits).toBe(2)
      expect(lastBody).not.toHaveProperty('response_format')
      expect(lastBody).not.toHaveProperty('stream_options')
      expect((lastBody.messages as { content: string }[])[0]!.content).toContain('JSON Schema')
      await p.invoke(schemaReq)
      expect(hits).toBe(3)
    } finally {
      rejectModern = false
    }
  })

  it('[R-PROV-12] only a 400 that names stream_options or response_format turns that feature off, and only that one; any other 400 is raised and changes nothing', async () => {
    const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
    const schemaReq: ModelRequest = { ...req, jsonSchema: { type: 'object', properties: { a: { type: 'string' } } } }
    longPromptMode = true
    try {
      hits = 0
      await expect(p.invoke(schemaReq)).rejects.toMatchObject({ status: 400 })
      expect(hits).toBe(1)
    } finally {
      longPromptMode = false
    }
    // The gateway then still gets the modern fields: nothing was switched off by the unrelated 400.
    hits = 0
    await p.invoke(schemaReq)
    expect(hits).toBe(1)
    expect(lastBody).toHaveProperty('stream_options')
    expect(lastBody).toHaveProperty('response_format')
    // A message that names only stream_options turns off only that.
    rejectModern = true
    rejectMessage = 'Unrecognized request argument supplied: stream_options'
    try {
      const q = createHttpProvider({ id: 'gw2', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
      await q.invoke(schemaReq)
      expect(lastBody).not.toHaveProperty('stream_options')
    } finally {
      rejectModern = false
      rejectMessage = 'Unrecognized request arguments: stream_options, response_format'
    }
  })

  it('[R-PROV-12] a gateway that names the two optional fields one at a time is corrected twice', async () => {
    const p = createHttpProvider({ id: 'gw3', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
    oneAtATime = true
    try {
      hits = 0
      await p.invoke({ ...req, jsonSchema: { type: 'object', properties: { a: { type: 'string' } } } })
      expect(hits).toBe(3)
      expect(lastBody).not.toHaveProperty('stream_options')
      expect(lastBody).not.toHaveProperty('response_format')
    } finally {
      oneAtATime = false
    }
  })

  it('[R-PROV-12] a missing API key fails without retry', async () => {
    const p = createHttpProvider({ id: 'api', type: 'api_key', protocol: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: async () => undefined })
    await expect(p.invoke(req)).rejects.toMatchObject({ message: 'Environment variable ANTHROPIC_API_KEY is missing', retryable: false, problem: { kind: 'key_missing', env: 'ANTHROPIC_API_KEY' } })
  })

  it('[R-PROV-03] HTTP status decides retryability', async () => {
    const p = createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` })
    for (const [status, retryable] of [[429, true], [503, true], [400, false], [401, false]] as const) {
      nextStatus = status
      await expect(p.invoke(req)).rejects.toMatchObject({ status, retryable })
    }
    nextStatus = 200
    expect(toProviderError({ name: 'APIUserAbortError' })).toEqual(new ProviderError('Request aborted', false))
  })

  it('[R-PROV-07] health checks: gateway counts models, api_key checks the variable, unreachable explains why', async () => {
    nextStatus = 200
    expect(await createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `${base}/v1` }).healthCheck()).toMatchObject({ ok: true, detail: '2 models' })
    expect(await createHttpProvider({ id: 'k', type: 'api_key', protocol: 'anthropic', baseURL: base, apiKeyEnv: 'K', apiKey: async () => 'x' }).healthCheck()).toMatchObject({ ok: true, detail: 'key from K · 2 models' })
    expect(await createHttpProvider({ id: 'k', type: 'api_key', protocol: 'anthropic', apiKeyEnv: 'K', apiKey: async () => '' }).healthCheck()).toEqual({
      ok: false,
      detail: 'Environment variable K is missing',
      problem: { kind: 'key_missing', env: 'K' }
    })
    // R-PROV-07: a key that is there but refused is not healthy.
    nextStatus = 401
    expect(await createHttpProvider({ id: 'k', type: 'api_key', protocol: 'anthropic', baseURL: base, apiKeyEnv: 'K', apiKey: async () => 'bad' }).healthCheck()).toMatchObject({ ok: false, problem: { kind: 'http_status', status: 401 } })
    nextStatus = 200
    const closed = createServer()
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', () => r()))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((r) => closed.close(() => r()))
    const down = await createHttpProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', baseURL: `http://127.0.0.1:${port}/v1` }).healthCheck()
    expect(down).toEqual({
      ok: false,
      detail: `Cannot reach http://127.0.0.1:${port}/v1 (connection refused)`,
      problem: { kind: 'unreachable', url: `http://127.0.0.1:${port}/v1` }
    })
  })
})

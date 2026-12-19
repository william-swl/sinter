// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ConfigSchema } from '../../../src/shared/schema'
import { cliArgs } from '../../../src/main/providers/cli'
import { ProviderRouter } from '../../../src/main/providers/router'
import { extractJson, invokeJson, parseStructured, toJsonSchema } from '../../../src/main/learning/structured'
import { ProviderError, type ModelProvider, type ModelRequest } from '../../../src/main/providers/types'

const Out = z.object({ ids: z.array(z.string()).max(2) })

describe('structured output', () => {
  it('[R-PROV-13] a brace group in the introduction is not the answer', () => {
    expect(extractJson('Using {x} as the key, the result is: {"ok": true}')).toEqual({ ok: true })
    expect(() => extractJson('only {x} here')).toThrow()
  })

  it('[R-PROV-13] a code sample inside a string value keeps its fences', () => {
    expect(extractJson('```json\n{"reason": "use ```js\\nx()\\n``` here", "n": 1}\n```')).toEqual({ reason: 'use ```js\nx()\n``` here', n: 1 })
  })

  it('[R-PROV-13] extracts the first balanced object, ignoring fences and braces in strings', () => {
    expect(extractJson('Sure!\n```json\n{"a": "x}y", "b": {"c": 1}}\n```\ntrailing {"no": 1}')).toEqual({ a: 'x}y', b: { c: 1 } })
    expect(() => extractJson('no json here')).toThrow('No JSON object')
    expect(() => extractJson('{"a": 1')).toThrow('Unbalanced')
  })

  it('[R-PROV-13] validation failures name the first problem and are retryable', () => {
    expect(parseStructured('{"ids":["a"]}', Out)).toEqual({ ids: ['a'] })
    expect(() => parseStructured('{"ids":["a","b","c"]}', Out)).toThrow(/does not match the schema: ids: /)
    try {
      parseStructured('nope', Out)
    } catch (e) {
      expect(e).toBeInstanceOf(ProviderError)
      expect((e as ProviderError).retryable).toBe(true)
    }
  })

  it('[R-PROV-13] CLI requests carry the schema in the system prompt', () => {
    const req: ModelRequest = { traceId: 't', taskType: 'raw_router', model: 'm', systemPrompt: 'Pick sections.', messages: [], jsonSchema: toJsonSchema(Out) }
    const args = cliArgs('claude', req)
    const system = args[args.indexOf('--system-prompt') + 1]!
    expect(system.startsWith('Pick sections.\n\nRespond with only a JSON object')).toBe(true)
    expect(system).toContain('"ids"')
  })

  it('[R-PROV-13] invokeJson retries once on a malformed reply, then fails', async () => {
    const replies = ['not json', '{"ids":["s1"]}']
    const seen: ModelRequest[] = []
    const provider: ModelProvider = {
      id: 'p',
      type: 'cli',
      healthCheck: async () => ({ ok: true }),
      invoke: async (req) => {
        seen.push(req)
        return { text: replies.shift() ?? 'still bad', usage: { ttftMs: 0, durationMs: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 } }
      }
    }
    const config = ConfigSchema.parse({ providers: { p: { type: 'cli', command: 'x' } }, routing: { raw_router: { provider: 'p', model: 'm' } } })
    const router = new ProviderRouter({ config, providers: new Map([['p', provider]]) })
    await expect(invokeJson(router, 'raw_router', { systemPrompt: 's', messages: [] }, Out)).resolves.toEqual({ ids: ['s1'] })
    expect(seen[0]!.jsonSchema).toMatchObject({ type: 'object' })
    await expect(invokeJson(router, 'raw_router', { systemPrompt: 's', messages: [] }, Out)).rejects.toThrow(/not valid JSON/)
  })
})

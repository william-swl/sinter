// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ConfigSchema, type Config } from '../../../src/shared/schema'
import type { Logger } from '../../../src/main/observability/logger'
import { withTrace } from '../../../src/main/observability/trace'
import { createProviders } from '../../../src/main/providers/factory'
import { budgetWeight, CircuitOpenError, ProviderRouter, RoutingError, type CircuitState } from '../../../src/main/providers/router'
import { cacheHitRate, ProviderError, type ModelProvider, type ModelRequest, type ModelResult } from '../../../src/main/providers/types'

function config(execution: Record<string, unknown> = {}, extraRouting: Record<string, unknown> = {}): Config {
  return ConfigSchema.parse({
    providers: { fake: { type: 'cli', command: 'fake' } },
    routing: { chat_primary: { provider: 'fake', model: 'big' }, queue_resolver: { provider: 'fake', model: 'small' }, ...extraRouting },
    execution: { max_retries: 2, max_concurrency: 2, circuit_breaker: { consecutive_failures: 3, max_tokens_per_10min: 1000 }, ...execution }
  })
}

const ok = (tokens = 10): ModelResult => ({
  text: 'ok',
  usage: { ttftMs: 5, durationMs: 9, inputTokens: tokens / 2, outputTokens: tokens / 2, cacheReadTokens: 0, cacheCreationTokens: 0 }
})

type Script = (req: ModelRequest) => Promise<ModelResult>

function fakeProvider(script: Script): ModelProvider & { calls: ModelRequest[] } {
  const calls: ModelRequest[] = []
  return { id: 'fake', type: 'cli', calls, healthCheck: async () => ({ ok: true, detail: 'v1' }), invoke: (req) => (calls.push(req), script(req)) }
}

function memoryLogger(): Logger & { events: { event: string; payload: Record<string, unknown> }[] } {
  const events: { event: string; payload: Record<string, unknown> }[] = []
  return { events, log: (event, payload = {}) => (events.push({ event, payload }), {} as never), flush: async () => {} }
}

function setup(script: Script, cfg = config()) {
  const provider = fakeProvider(script)
  const sleeps: number[] = []
  let clock = 0
  const circuit: CircuitState[] = []
  const logger = memoryLogger()
  const router = new ProviderRouter({
    config: cfg,
    providers: new Map([['fake', provider]]),
    logger,
    now: () => clock,
    sleep: async (ms) => void sleeps.push(ms),
    onCircuitChange: (s) => circuit.push(s)
  })
  return { router, provider, sleeps, circuit, logger, advance: (ms: number) => (clock += ms) }
}

const ask = { systemPrompt: 's', messages: [{ role: 'user' as const, content: 'q' }] }
const fail = (retryable: boolean) => () => Promise.reject(new ProviderError('down', retryable))

describe('ProviderRouter', () => {
  it('[R-PROV-01] routes by task type and names what is missing', async () => {
    const { router, provider } = setup(async () => ok())
    await router.invoke('queue_resolver', ask)
    expect(provider.calls[0]).toMatchObject({ taskType: 'queue_resolver', model: 'small', traceId: expect.stringMatching(/^tr_/) })
    expect(() => router.route('pdf_vision')).toThrow(new RoutingError('No route configured for task "pdf_vision" (routing.pdf_vision in config.yaml)'))
    const broken = new ProviderRouter({ config: config(), providers: new Map() })
    expect(() => broken.route('chat_primary')).toThrow('Route for "chat_primary" points to unknown provider "fake"')
  })

  it('[R-PROV-02] caps concurrent background calls; foreground calls bypass the cap', async () => {
    let active = 0
    let peak = 0
    const releases: (() => void)[] = []
    const { router } = setup(
      (req) =>
        new Promise((resolve) => {
          if (req.taskType === 'chat_primary') return resolve(ok())
          peak = Math.max(peak, ++active)
          releases.push(() => (active--, resolve(ok())))
        })
    )
    const background = Array.from({ length: 5 }, () => router.invoke('queue_resolver', ask))
    await new Promise((r) => setTimeout(r, 10))
    expect(releases).toHaveLength(2)
    await expect(router.invoke('chat_primary', ask)).resolves.toBeTruthy()
    while (releases.length) {
      releases.shift()!()
      await new Promise((r) => setTimeout(r, 5))
    }
    await Promise.all(background)
    expect(peak).toBe(2)
  })

  it('[R-PROV-03] retries retryable errors with exponential backoff, then gives up', async () => {
    const { router, provider, sleeps } = setup(fail(true))
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow('down')
    expect(provider.calls).toHaveLength(3)
    expect(sleeps).toEqual([500, 1000])
  })

  it('[R-PROV-03] a cancel ends the wait between retries at once, and no further attempt is made', async () => {
    const provider = fakeProvider(fail(true))
    const router = new ProviderRouter({ config: config(), providers: new Map([['fake', provider]]), sleep: (_ms, signal) => new Promise((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true })) })
    const controller = new AbortController()
    const call = router.invoke('queue_resolver', { ...ask, signal: controller.signal })
    await new Promise((r) => setTimeout(r, 10))
    expect(provider.calls).toHaveLength(1)
    controller.abort()
    await expect(call).rejects.toThrow()
    expect(provider.calls).toHaveLength(1)
  })

  it('[R-PROV-03] recovers when a retry succeeds; non-retryable errors fail at once', async () => {
    let n = 0
    const flaky = setup(() => (++n < 2 ? Promise.reject(new ProviderError('blip', true)) : Promise.resolve(ok())))
    await expect(flaky.router.invoke('queue_resolver', ask)).resolves.toMatchObject({ text: 'ok' })
    expect(flaky.sleeps).toEqual([500])
    const hard = setup(fail(false))
    await expect(hard.router.invoke('queue_resolver', ask)).rejects.toThrow('down')
    expect(hard.provider.calls).toHaveLength(1)
  })

  it('[R-PROV-04] a provider is paused after N consecutive failed background calls; a success of its own resets the count; chat failures do not count', async () => {
    let mode: 'fail' | 'ok' = 'fail'
    const { router, circuit } = setup(() => (mode === 'fail' ? Promise.reject(new ProviderError('x', false)) : Promise.resolve(ok())))
    for (let i = 0; i < 5; i++) await expect(router.invoke('chat_primary', ask)).rejects.toThrow()
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    mode = 'ok'
    await router.invoke('queue_resolver', ask)
    mode = 'fail'
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    expect(router.circuitState.open).toBe(false)
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    const cause = { kind: 'failures', count: 3 }
    const tripped = { open: true, reason: '3 consecutive background calls to fake failed', cause, providers: [{ id: 'fake', reason: '3 consecutive background calls to fake failed', cause }] }
    expect(router.circuitState).toEqual(tripped)
    expect(circuit).toEqual([tripped])
  })

  it('[R-PROV-04] a chat reply that succeeds between background failures does not reset their count', async () => {
    let mode: 'fail' | 'ok' = 'fail'
    const { router } = setup(() => (mode === 'fail' ? Promise.reject(new ProviderError('x', false)) : Promise.resolve(ok())))
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    mode = 'ok'
    await router.invoke('chat_primary', ask)
    mode = 'fail'
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    expect(router.circuitState.open).toBe(true)
  })

  it('[R-PROV-04] only the failing provider is paused; another provider keeps its background calls, and resuming one provider leaves the others', async () => {
    const bad = fakeProvider(() => Promise.reject(new ProviderError('x', false)))
    const good = fakeProvider(async () => ok())
    const router = new ProviderRouter({
      config: ConfigSchema.parse({
        providers: { bad: { type: 'cli', command: 'x' }, good: { type: 'cli', command: 'y' } },
        routing: { chat_primary: { provider: 'good', model: 'big' }, queue_resolver: { provider: 'bad', model: 'small' }, session_summarizer: { provider: 'good', model: 'small' } },
        execution: { max_retries: 0, max_concurrency: 2, circuit_breaker: { consecutive_failures: 3, max_tokens_per_10min: 1000 } }
      }),
      providers: new Map([['bad', bad], ['good', good]]),
      sleep: async () => {}
    })
    for (let i = 0; i < 3; i++) await expect(router.invoke('queue_resolver', ask)).rejects.toThrow('x')
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow('Background tasks are paused')
    expect(bad.calls).toHaveLength(3)
    await expect(router.invoke('session_summarizer', ask)).resolves.toMatchObject({ text: 'ok' })
    expect(router.circuitState.providers?.map((p) => p.id)).toEqual(['bad'])
    router.resume('good')
    expect(router.circuitState.open).toBe(true)
    router.resume('bad')
    expect(router.circuitState).toEqual({ open: false })
  })

  it('[R-PROV-05] trips when background tokens exceed the 10-minute budget; old usage slides out', async () => {
    const { router, advance } = setup(async () => ok(400))
    await router.invoke('queue_resolver', ask)
    await router.invoke('queue_resolver', ask)
    advance(10 * 60 * 1000)
    await router.invoke('queue_resolver', ask)
    await router.invoke('chat_primary', ask)
    await router.invoke('chat_primary', ask)
    expect(router.circuitState.open).toBe(false)
    await router.invoke('queue_resolver', ask)
    await router.invoke('queue_resolver', ask)
    expect(router.circuitState).toEqual({
      open: true,
      reason: 'background token budget exceeded (1200 > 1000 in 10 min)',
      cause: { kind: 'tokens', tokens: 1200, budget: 1000 }
    })
  })

  it('[R-CTX-08] a user cancellation does not count as a provider failure', async () => {
    const { router } = setup(
      (req) =>
        new Promise((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new ProviderError('Request aborted', false)))
        }),
      config({ circuit_breaker: { consecutive_failures: 1, max_tokens_per_10min: 1000 } })
    )
    const controller = new AbortController()
    const pending = router.invoke('chat_primary', { ...ask, signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toEqual(new ProviderError('Request aborted', false))
    expect(router.circuitState.open).toBe(false)
  })

  it('[R-PROV-06] an open circuit blocks background calls only, logs once, and resume clears it', async () => {
    const { router, provider, logger, circuit } = setup(fail(false))
    for (let i = 0; i < 3; i++) await expect(router.invoke('queue_resolver', ask)).rejects.toThrow()
    const calls = provider.calls.length
    await expect(router.invoke('wiki_compiler', ask)).rejects.toBeInstanceOf(RoutingError)
    await expect(router.invoke('queue_resolver', ask)).rejects.toBeInstanceOf(CircuitOpenError)
    expect(provider.calls).toHaveLength(calls)
    await expect(router.invoke('chat_primary', ask)).rejects.toThrow('down')
    expect(provider.calls).toHaveLength(calls + 1)
    expect(logger.events.filter((e) => e.event === 'circuit.tripped')).toHaveLength(1)

    router.resume()
    expect(router.circuitState).toEqual({ open: false })
    expect(circuit.at(-1)).toEqual({ open: false })
    await expect(router.invoke('queue_resolver', ask)).rejects.toThrow('down')
    expect(router.circuitState.open).toBe(false)
  })

  it('[R-PROV-11] logs every call with routing, usage, retries and the full prompt', async () => {
    const { router, logger } = setup(async () => ok(10), ConfigSchema.parse({ ...config(), observability: { log_full_prompts: true } }))
    await withTrace(() => router.invoke('queue_resolver', ask), 'tr_fixed')
    const call = logger.events.find((e) => e.event === 'llm.call')!
    expect(call.payload).toEqual({
      task_type: 'queue_resolver',
      provider: 'fake',
      model: 'small',
      retries: 0,
      ok: true,
      ttft_ms: 5,
      duration_ms: 9,
      usage: { input_tokens: 5, output_tokens: 5, cache_read_tokens: 0, cache_creation_tokens: 0 },
      timings_ms: { queue: 0, spawn: null, handshake: null, first_text: null, complete: null, exit: null },
      full_prompt: { system: 's', messages: ask.messages },
      raw_output: 'ok'
    })
    const quiet = setup(fail(false), ConfigSchema.parse({ ...config(), observability: { log_full_prompts: false } }))
    await expect(quiet.router.invoke('queue_resolver', ask)).rejects.toThrow()
    const failed = quiet.logger.events.find((e) => e.event === 'llm.call')!
    expect(failed.payload).toMatchObject({ ok: false, error: 'down' })
    expect(failed.payload).not.toHaveProperty('full_prompt')
  })

  it('[R-PROV-07] builds one provider per config entry and checks them all', async () => {
    const cfg = ConfigSchema.parse({
      providers: {
        c: { type: 'cli', command: 'claude' },
        g: { type: 'gateway', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:9/v1' },
        k: { type: 'api_key', protocol: 'anthropic', api_key_env: 'MY_KEY', base_url: 'http://127.0.0.1:9' }
      }
    })
    const providers = createProviders(cfg, async () => ({ MY_KEY: 'sk-ant-xxxxxxxxxxxxxxxxxxxx' }))
    expect([...providers.values()].map((p) => [p.id, p.type])).toEqual([['c', 'cli'], ['g', 'gateway'], ['k', 'api_key']])
    const health = await new ProviderRouter({ config: cfg, providers: new Map([['k', providers.get('k')!]]) }).healthCheckAll()
    // The key is there, but the service behind it is not: that is no longer a green light (R-PROV-07).
    expect(health.get('k')).toMatchObject({ ok: false })
  })

  it('[R-PROV-05] cached prompt tokens count a tenth against the budget', async () => {
    const cached = (): ModelResult => ({ text: 'x', usage: { ttftMs: 1, durationMs: 1, inputTokens: 900, outputTokens: 100, cacheReadTokens: 800, cacheCreationTokens: 0 } })
    expect(budgetWeight(cached().usage)).toBe(280)
    const { router } = setup(async () => cached())
    for (let i = 0; i < 3; i++) await router.invoke('queue_resolver', ask)
    // 3 × 1000 raw tokens would exceed the 1000 budget; weighted it is 840.
    expect(router.circuitState.open).toBe(false)
    await router.invoke('queue_resolver', ask)
    expect(router.circuitState.open).toBe(true)
  })

  it('[R-OBS-08] background calls are summed per task since launch; chat calls are not part of it', async () => {
    const result = (input: number, cached: number): ModelResult => ({ text: 'x', usage: { ttftMs: 1, durationMs: 1, inputTokens: input, outputTokens: 1, cacheReadTokens: cached, cacheCreationTokens: 0 } })
    const outputs = [result(100, 0), result(100, 80), result(50, 50)]
    const { router } = setup(async () => outputs.shift()!)
    await router.invoke('queue_resolver', ask)
    await router.invoke('queue_resolver', ask)
    await router.invoke('chat_primary', ask)
    expect(router.backgroundUsage()).toEqual([{ task: 'queue_resolver', calls: 2, input: 200, cacheRead: 80 }])
  })

  it('[R-OBS-08] a router built after a settings change carries on from the totals of the one it replaces', async () => {
    const result = (input: number, cached: number): ModelResult => ({ text: 'x', usage: { ttftMs: 1, durationMs: 1, inputTokens: input, outputTokens: 1, cacheReadTokens: cached, cacheCreationTokens: 0 } })
    const first = setup(async () => result(100, 50))
    await first.router.invoke('queue_resolver', ask)
    const next = new ProviderRouter({ config: config(), providers: new Map([['fake', fakeProvider(async () => result(100, 100))]]), usage: first.router.usage })
    await next.invoke('queue_resolver', ask)
    expect(next.backgroundUsage()).toEqual([{ task: 'queue_resolver', calls: 2, input: 200, cacheRead: 150 }])
    // The old router and the new one count into the same numbers, so a call still running through the old one is not lost.
    expect(first.router.backgroundUsage()[0]!.calls).toBe(2)
  })

  it('[R-PROV-14] cache hit rate is cached tokens over all prompt tokens', () => {
    expect(cacheHitRate({ inputTokens: 120, cacheReadTokens: 100 })).toBeCloseTo(0.8333, 4)
    expect(cacheHitRate({ inputTokens: 0, cacheReadTokens: 0 })).toBe(0)
  })
})

import { AsyncLocalStorage } from 'node:async_hooks'
import { ulid } from 'ulid'

/** R-OBS-02: one trace id per call chain, propagated across awaits. */

const storage = new AsyncLocalStorage<string>()

export function newTraceId(): string {
  return `tr_${ulid()}`
}

export function currentTraceId(): string | undefined {
  return storage.getStore()
}

/** Run `fn` inside a trace. An outer trace is kept, so nested calls share it. */
export function withTrace<T>(fn: () => T, traceId?: string): T {
  const existing = storage.getStore()
  if (existing) return fn()
  return storage.run(traceId ?? newTraceId(), fn)
}

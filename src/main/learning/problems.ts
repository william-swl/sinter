import type { TaskProblem } from '../../shared/workspace'
import { CircuitOpenError, RoutingError } from '../providers/router'
import { ProviderError } from '../providers/types'

/** Map any failure from a background task onto a structured, localizable problem. */
export function toTaskProblem(e: unknown): TaskProblem {
  if (e instanceof CircuitOpenError) return { kind: 'circuit_open' }
  if (e instanceof RoutingError) {
    const task = /task "([^"]+)"|for "([^"]+)"/.exec(e.message)
    return { kind: 'no_route', task: task?.[1] ?? task?.[2] ?? '' }
  }
  if (e instanceof ProviderError) {
    if (/not valid JSON|does not match the schema/.test(e.message)) return { kind: 'invalid_output', message: e.message }
    return { kind: 'provider', message: e.message, ...(e.problem ? { health: e.problem } : {}) }
  }
  if (e instanceof TaskError) return e.problem
  return { kind: 'unreadable', message: (e as Error)?.message ?? String(e) }
}

/** An error that already carries its structured problem. */
export class TaskError extends Error {
  constructor(readonly problem: TaskProblem) {
    super('message' in problem ? problem.message : problem.kind)
    this.name = 'TaskError'
  }
}

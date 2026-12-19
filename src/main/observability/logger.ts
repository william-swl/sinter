import { appendFile, mkdir, open, readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogEvent } from '../../shared/schema'
import { sanitize } from './sanitizer'
import { currentTraceId, newTraceId } from './trace'

export const LOGS_DIR = '.workbench/logs'
const FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/
const DAY_MS = 86_400_000

export interface LoggerOptions {
  /** Workspace root. */
  root: string
  workspace: string
  retentionDays: number
  maxBytes: number
  now?: () => Date
  onEvent?: (event: LogEvent) => void
}

export interface Logger {
  log(event: string, payload?: Record<string, unknown>, opts?: { actor?: LogEvent['actor'] }): LogEvent
  /** Resolves once every queued write (and prune) has reached disk. */
  flush(): Promise<void>
}

/** R-OBS-05: the UTC calendar date of a timestamp. */
export function logFileName(ts: Date): string {
  return `${ts.toISOString().slice(0, 10)}.jsonl`
}

async function remove(path: string): Promise<boolean> {
  try {
    await unlink(path)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}

/** R-OBS-06 / R-OBS-07: delete files outside the retention window, then oldest files until under the size cap. */
export async function pruneLogs(dir: string, now: Date, retentionDays: number, maxBytes: number): Promise<string[]> {
  const today = now.toISOString().slice(0, 10)
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - (retentionDays - 1) * DAY_MS).toISOString().slice(0, 10)
  let names: string[]
  try {
    names = (await readdir(dir)).filter((n) => FILE.test(n)).sort()
  } catch {
    return []
  }
  const deleted: string[] = []
  const kept: { name: string; size: number }[] = []
  for (const name of names) {
    if (name.slice(0, 10) < cutoff) {
      if (await remove(join(dir, name))) deleted.push(name)
    } else {
      try {
        kept.push({ name, size: (await stat(join(dir, name))).size })
      } catch {
        // Pruned by another process in the meantime.
      }
    }
  }
  let total = kept.reduce((sum, f) => sum + f.size, 0)
  for (const f of kept) {
    if (total <= maxBytes || f.name.slice(0, 10) === today) break
    if (await remove(join(dir, f.name))) deleted.push(f.name)
    total -= f.size
  }
  return deleted
}

export function createLogger(opts: LoggerOptions): Logger {
  const dir = join(opts.root, LOGS_DIR)
  const now = opts.now ?? (() => new Date())
  let queue: Promise<unknown> = mkdir(dir, { recursive: true }).then(() => pruneLogs(dir, now(), opts.retentionDays, opts.maxBytes)).catch(() => undefined)
  let currentDay = now().toISOString().slice(0, 10)

  const enqueue = (task: () => Promise<unknown>) => {
    // A failed write (a full disk, say) is dropped, not kept as the queue's end: later writes and flush() carry on.
    queue = queue.then(task, task).catch(() => undefined)
  }

  return {
    log(event, payload = {}, { actor = 'system' } = {}) {
      const ts = now()
      const entry: LogEvent = {
        ts: ts.toISOString(),
        trace_id: currentTraceId() ?? newTraceId(),
        event,
        workspace: opts.workspace,
        actor,
        payload: sanitize(payload) as Record<string, unknown>
      }
      const day = entry.ts.slice(0, 10)
      if (day !== currentDay) {
        currentDay = day
        enqueue(() => pruneLogs(dir, ts, opts.retentionDays, opts.maxBytes))
      }
      enqueue(() => appendFile(join(dir, logFileName(ts)), `${JSON.stringify(entry)}\n`))
      opts.onEvent?.(entry)
      return entry
    },
    async flush() {
      await queue
    }
  }
}

const MAX_HISTORY_EVENTS = 20000

/** The Activity view reads at most this much from the end of one day's file. */
const TAIL_BYTES = 4 * 1024 * 1024

async function readTail(path: string): Promise<string> {
  const handle = await open(path, 'r').catch(() => null)
  if (!handle) return ''
  try {
    const { size } = await handle.stat()
    const start = Math.max(0, size - TAIL_BYTES)
    const buffer = Buffer.alloc(size - start)
    await handle.read(buffer, 0, buffer.length, start)
    const text = buffer.toString('utf8')
    // A cut in the middle of a line leaves a fragment at the start; drop it.
    if (start === 0) return text
    const cut = text.indexOf('\n')
    return cut < 0 ? '' : text.slice(cut + 1)
  } finally {
    await handle.close()
  }
}

const localDay = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/**
 * R-OBS-05: files are named by UTC date, but "today" is the person's local day, which can straddle two or three of them:
 * the neighbouring files are read too and events are kept by their local date. Only the tail of each file is read.
 */
export async function readLogs(root: string, todayOnly = true) {
  const dir = join(root, LOGS_DIR)
  const now = new Date()
  const names = todayOnly
    ? [-1, 0, 1].map((d) => logFileName(new Date(now.getTime() + d * DAY_MS)))
    : (await readdir(dir).catch(() => [] as string[])).filter((f) => FILE.test(f)).sort()
  const today = localDay(now)
  let events: LogEvent[] = []
  // The whole history is read from the newest file back and stops once it has enough: the newest events are the ones that matter.
  for (const name of todayOnly ? names : [...names].reverse()) {
    if (!todayOnly && events.length >= MAX_HISTORY_EVENTS) break
    const text = await readTail(join(dir, name))
    const found: LogEvent[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const e = JSON.parse(line)
        if (typeof e.ts === 'string' && typeof e.event === 'string' && typeof e.trace_id === 'string' && e.payload && (!todayOnly || localDay(new Date(e.ts)) === today)) found.push(e)
      } catch {
        continue
      }
    }
    events = todayOnly ? [...events, ...found] : [...found, ...events]
  }
  return todayOnly ? events : events.slice(-MAX_HISTORY_EVENTS)
}

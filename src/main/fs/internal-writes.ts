import { createHash } from 'node:crypto'

/** Marker registered for a file the app is about to delete. */
export const DELETED = 'DELETED'

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/** A temporary file's events arrive right after the rename; ten minutes is far longer than that. */
const TRANSIENT_TTL_MS = 10 * 60_000

/**
 * R-FS-08 / R-FS-09: hashes of content the app itself is about to write, keyed by workspace-relative path.
 * The watcher consumes a matching entry and ignores the event; anything else is an external edit.
 */
export class InternalWrites {
  private readonly pending = new Map<string, string[]>()
  /** Temporary-file paths with the time they were marked: each name is used once, so old ones are dropped. */
  private readonly transient = new Map<string, number>()

  register(path: string, hash: string): void {
    this.pending.set(path, [...(this.pending.get(path) ?? []), hash])
  }

  /** Whether the app has an unconsumed write registered for `path`. */
  has(path: string): boolean {
    return this.pending.has(path)
  }

  /** True (and the entry is consumed) when `hash` is a write the app made to `path`. */
  consume(path: string, hash: string): boolean {
    const list = this.pending.get(path)
    const i = list?.indexOf(hash) ?? -1
    if (!list || i < 0) return false
    list.splice(i, 1)
    if (list.length === 0) this.pending.delete(path)
    return true
  }

  /**
   * R-FS-09: a temporary file the app creates next to the target while writing atomically. Its events
   * arrive after the rename, so the path stays marked for the rest of the session.
   */
  markTransient(path: string): void {
    const now = Date.now()
    for (const [p, at] of this.transient) {
      if (now - at <= TRANSIENT_TTL_MS) break
      this.transient.delete(p)
    }
    this.transient.set(path, now)
  }

  isTransient(path: string): boolean {
    const at = this.transient.get(path)
    return at !== undefined && Date.now() - at <= TRANSIENT_TTL_MS
  }
}

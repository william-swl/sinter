import { createHash } from 'node:crypto'

/** Marker registered for a file the app is about to delete. */
export const DELETED = 'DELETED'

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * R-FS-08 / R-FS-09: hashes of content the app itself is about to write, keyed by workspace-relative path.
 * The watcher consumes a matching entry and ignores the event; anything else is an external edit.
 */
export class InternalWrites {
  private readonly pending = new Map<string, string[]>()
  private readonly transient = new Set<string>()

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
    this.transient.add(path)
  }

  isTransient(path: string): boolean {
    return this.transient.has(path)
  }
}

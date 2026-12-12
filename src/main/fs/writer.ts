import { mkdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import type { TimelineEntry } from '../../shared/schema'
import { createSnapshot, listTimeline, restoreChanges } from '../history/snapshots'
import { currentTraceId } from '../observability/trace'
import { INDEX_FILE } from './index-projection'
import { DELETED, InternalWrites, sha256 } from './internal-writes'

export interface FileChange {
  /** Workspace-relative path. */
  path: string
  /** New content, or null to delete. */
  content: string | Buffer | null
}

export interface CommitMeta {
  actor: TimelineEntry['actor']
  reason: string
}

/** Derived files are regenerated from the SSOT and never snapshotted (R-FS-08). */
const DERIVED = new Set([INDEX_FILE])

/**
 * R-FS-08 / R-SNAP-04: the only way the app writes to a workspace.
 * Commits run strictly one after another: snapshot → register hashes → atomic write → onCommitted.
 */
export class Writer {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly root: string,
    private readonly internal: InternalWrites,
    private readonly onCommitted: (paths: string[]) => void = () => {}
  ) {}

  commit(changes: FileChange[], meta: CommitMeta, opts: { snapshotDerived?: boolean } = {}): Promise<TimelineEntry | null> {
    const run = async () => {
      const tracked = changes.filter((c) => opts.snapshotDerived || !DERIVED.has(c.path)).map((c) => c.path)
      const traceId = currentTraceId()
      const entry = tracked.length > 0 ? await createSnapshot(this.root, tracked, { ...meta, ...(traceId ? { traceId } : {}) }) : null
      for (const change of changes) {
        const abs = join(this.root, change.path)
        if (change.content === null) {
          this.internal.register(change.path, DELETED)
          await unlink(abs).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== 'ENOENT') throw e
          })
        } else {
          this.internal.register(change.path, sha256(change.content))
          await mkdir(dirname(abs), { recursive: true })
          await writeFileAtomic(abs, change.content)
        }
      }
      this.onCommitted(changes.map((c) => c.path))
      return entry
    }
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** R-SNAP-02 / R-SNAP-03: restore snapshot `id`; the current state is snapshotted first, so it can be undone. */
  async restore(id: string): Promise<TimelineEntry> {
    const entry = (await listTimeline(this.root)).find((e) => e.snapshot_id === id)
    if (!entry) throw new Error(`Unknown snapshot: ${id}`)
    const undo = await this.commit(await restoreChanges(this.root, entry), { actor: 'user', reason: `rollback to ${id}` })
    return undo!
  }
}

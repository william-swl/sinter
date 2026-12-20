import { mkdir, unlink, readFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import type { TimelineEntry } from '../../shared/schema'
import { createSnapshot, listTimeline, restoreChanges } from '../history/snapshots'
import { currentTraceId } from '../observability/trace'
import { DELETED, InternalWrites, sha256 } from './internal-writes'

export class VersionConflict extends Error {}
export interface FileChange {
  expected?: string | null
  /** Workspace-relative path. */
  path: string
  /** New content, or null to delete. */
  content: string | Buffer | null
}

export interface CommitMeta {
  actor: TimelineEntry['actor']
  reason: string
}

/** R-FS-08: only knowledge files land on the snapshot timeline. */
export function isSnapshotted(path: string): boolean {
  return /^(concepts|claims)\/[^/]+\.md$/.test(path) || path === GRAPH_FILE
}

export const GRAPH_FILE = '.workbench/graph.json'

/** Atomic write with the temporary-file hook; tests replace it to control how long the temporary file lives. */
export type AtomicWrite = (abs: string, content: string | Buffer, opts?: { tmpfileCreated?: (tmp: string) => void }) => Promise<void>

export const atomicWrite: AtomicWrite = (abs, content, opts) => writeFileAtomic(abs, content, opts)

/**
 * R-FS-08 / R-SNAP-04: the only way the app writes to a workspace.
 * Commits run strictly one after another: snapshot → register hashes → atomic write → onCommitted.
 */
export class Writer {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly root: string,
    private readonly internal: InternalWrites,
    private readonly onCommitted: (paths: string[]) => void = () => {},
    private readonly write: AtomicWrite = atomicWrite
  ) {}

  idle() {
    return this.queue
  }

  commit(changes: FileChange[], meta: CommitMeta, opts: { forceSnapshot?: boolean } = {}): Promise<TimelineEntry | null> {
    const run = async () => {
      for (const item of changes) {
        if (item.expected === undefined) continue
        const actual = await readFile(join(this.root, item.path)).then(sha256, (e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') return null
          throw e
        })
        if (actual !== item.expected) throw new VersionConflict(item.path)
      }
      const tracked = changes.filter((c) => opts.forceSnapshot || isSnapshotted(c.path)).map((c) => c.path)
      const traceId = currentTraceId()
      const entry = tracked.length > 0 ? await createSnapshot(this.root, tracked, { ...meta, ...(traceId ? { traceId } : {}) }) : null
      // R-FS-08: a commit of several files is all or nothing. What is on disk now is kept in memory so a failure part-way can put it back.
      const backups = new Map<string, Buffer | null>()
      if (changes.length > 1) {
        for (const change of changes) {
          backups.set(change.path, await readFile(join(this.root, change.path)).catch((e: NodeJS.ErrnoException) => {
            if (e.code === 'ENOENT') return null
            throw e
          }))
        }
      }
      const done: string[] = []
      try {
        await this.apply(changes, done)
      } catch (e) {
        await this.rollback(done, backups)
        this.onCommitted(done)
        throw e
      }
      this.onCommitted(changes.map((c) => c.path))
      return entry
    }
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** Puts back the files a failed commit had already written. Best effort: a file that cannot be restored is left for the person to see in History. */
  private async rollback(done: string[], backups: Map<string, Buffer | null>): Promise<void> {
    for (const path of [...done].reverse()) {
      const before = backups.get(path)
      if (before === undefined) continue
      const abs = join(this.root, path)
      try {
        if (before === null) {
          this.internal.register(path, DELETED)
          // Already gone: no event is coming, so the registration is taken back at once.
          await unlink(abs).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== 'ENOENT') throw e
            this.internal.consume(path, DELETED)
          })
        } else {
          this.internal.register(path, sha256(before))
          await this.write(abs, before, { tmpfileCreated: (tmp) => this.internal.markTransient(relative(this.root, tmp).split(sep).join('/')) })
        }
      } catch {
        // Nothing was put back, so the registration would only swallow a later real change.
        this.internal.consume(path, before === null ? DELETED : sha256(before))
        continue
      }
    }
  }

  private async apply(changes: FileChange[], done: string[]): Promise<void> {
    for (const change of changes) {
      const abs = join(this.root, change.path)
      if (change.content === null) {
        this.internal.register(change.path, DELETED)
        try {
          await unlink(abs).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== 'ENOENT') throw e
            this.internal.consume(change.path, DELETED)
          })
        } catch (e) {
          // Nothing was deleted, so no event is coming: the registration would only swallow a later real one.
          this.internal.consume(change.path, DELETED)
          throw e
        }
      } else {
        const hash = sha256(change.content)
        this.internal.register(change.path, hash)
        try {
          await mkdir(dirname(abs), { recursive: true })
          // R-FS-09: the temporary file sits in a watched folder; its events are not external edits.
          await this.write(abs, change.content, {
            tmpfileCreated: (tmp) => this.internal.markTransient(relative(this.root, tmp).split(sep).join('/'))
          })
        } catch (e) {
          this.internal.consume(change.path, hash)
          throw e
        }
      }
      done.push(change.path)
    }
  }

  /** R-SNAP-02 / R-SNAP-03: restore snapshot `id`; the current state is snapshotted first, so it can be undone. */
  async restore(id: string): Promise<TimelineEntry> {
    const entry = (await listTimeline(this.root)).find((e) => e.snapshot_id === id)
    if (!entry) throw new Error(`Unknown snapshot: ${id}`)
    const undo = await this.commit(await restoreChanges(this.root, entry), { actor: 'user', reason: `rollback to ${id}` })
    return undo!
  }
}

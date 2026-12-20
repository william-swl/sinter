import { appendFile, copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ulid } from 'ulid'
import { TimelineEntrySchema, isRestorable, type TimelineEntry } from '../../shared/schema'
import { existsStrict } from '../fs/read'

export const HISTORY_DIR = '.workbench/history'
export const TIMELINE_FILE = `${HISTORY_DIR}/timeline.jsonl`


export interface SnapshotMeta {
  actor: TimelineEntry['actor']
  reason: string
  traceId?: string
}

/** R-SNAP-01: copy the pre-change state of `files` and append a timeline entry. */
export async function createSnapshot(root: string, files: string[], meta: SnapshotMeta, now = new Date()): Promise<TimelineEntry> {
  const id = `snap_${ulid(now.getTime())}`
  const affected: string[] = []
  const absent: string[] = []
  try {
    for (const rel of [...new Set(files)].sort()) {
      const src = join(root, rel)
      if (await existsStrict(src)) {
        const dest = join(root, HISTORY_DIR, id, rel)
        await mkdir(dirname(dest), { recursive: true })
        await copyFile(src, dest)
        affected.push(rel)
      } else {
        absent.push(rel)
      }
    }
  } catch (e) {
    // A half-copied snapshot is not on the timeline and would only take space.
    await rm(join(root, HISTORY_DIR, id), { recursive: true, force: true }).catch(() => undefined)
    throw e
  }
  const entry: TimelineEntry = {
    snapshot_id: id,
    ts: now.toISOString(),
    actor: meta.actor,
    reason: meta.reason,
    affected_files: affected,
    absent,
    ...(meta.traceId ? { trace_id: meta.traceId } : {})
  }
  await mkdir(join(root, HISTORY_DIR), { recursive: true })
  await appendFile(join(root, TIMELINE_FILE), `${JSON.stringify(entry)}\n`)
  return entry
}

/** R-SNAP-05: newest first; corrupt lines are skipped. With a `limit` only the newest lines are read and checked. */
export async function listTimeline(root: string, limit = Infinity): Promise<TimelineEntry[]> {
  let text: string
  try {
    text = await readFile(join(root, TIMELINE_FILE), 'utf-8')
  } catch (e) {
    // Only "no timeline yet" is an empty history; a permission or I/O error is the caller's to show.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const entries: TimelineEntry[] = []
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
    const line = lines[i]!
    if (!line.trim()) continue
    try {
      const parsed = TimelineEntrySchema.safeParse(JSON.parse(line))
      if (parsed.success) entries.push(parsed.data)
    } catch {
      // Skip corrupt line.
    }
  }
  return entries
}

/** The file changes that bring the workspace back to snapshot `entry` (R-SNAP-03). */
export async function restoreChanges(root: string, entry: TimelineEntry): Promise<{ path: string; content: Buffer | null }[]> {
  if (
    !/^snap_[0-9A-HJKMNP-TV-Z]{26}$/.test(entry.snapshot_id) ||
    !isRestorable(entry)
  )
    throw new Error('Invalid snapshot path')
  const restored = await Promise.all(
    entry.affected_files.map(async (rel) => ({
      path: rel,
      content: await readFile(join(root, HISTORY_DIR, entry.snapshot_id, rel)).catch((e: Error) => {
        throw new Error(`The saved copy of ${rel} could not be read: ${e.message}`)
      })
    }))
  )
  return [...restored, ...entry.absent.map((rel) => ({ path: rel, content: null }))]
}

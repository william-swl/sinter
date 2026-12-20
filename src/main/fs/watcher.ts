import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { DELETED, InternalWrites } from './internal-writes'

/** Streaming SHA-256, so a large file never sits in memory whole. */
async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

export const WATCHED_DIRS = ['concepts', 'claims', 'raw', 'sessions']
export const DEBOUNCE_MS = 150

export interface WatcherOptions {
  root: string
  internal: InternalWrites
  onExternalChange: (paths: string[]) => void
  debounceMs?: number
}

/**
 * R-FS-09: watch the SSOT folders; app-made writes (hash registered in InternalWrites) are swallowed,
 * external edits are debounced and reported.
 */
export class WorkspaceWatcher {
  private watcher: FSWatcher | null = null
  private pending = new Set<string>()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly opts: WatcherOptions) {}

  private stopped = false

  async start(): Promise<void> {
    const { root } = this.opts
    this.watcher = watch(WATCHED_DIRS.map((d) => join(root, d)), {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 },
      // Judged on the path inside the workspace, so a workspace under a hidden parent (~/.local/…) still works.
      ignored: (path) => relative(root, path).split(sep).some((part) => part.startsWith('.') && part.length > 1)
    })
    const handle = (kind: 'change' | 'unlink') => (abs: string) => void this.onEvent(relative(root, abs).split(sep).join('/'), kind)
    this.watcher.on('add', handle('change')).on('change', handle('change')).on('unlink', handle('unlink'))
    await new Promise<void>((resolve) => this.watcher!.once('ready', () => resolve()))
  }

  private async onEvent(path: string, kind: 'change' | 'unlink'): Promise<void> {
    // R-FS-09: the app's own temporary files are never external edits.
    if (this.opts.internal.isTransient(path)) return
    // Only a file the app wrote can match an internal write, so only then is it worth reading at all.
    if (this.opts.internal.has(path)) {
      let hash = DELETED
      if (kind === 'change') {
        try {
          hash = await hashFile(join(this.opts.root, path))
        } catch (e) {
          // A change whose file is already gone is followed by the real unlink; that one matches the delete marker.
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
          hash = DELETED
        }
      }
      if (this.opts.internal.consume(path, hash)) return
    }
    // Stopped while the file was being read: nothing is reported for a workspace that is no longer watched.
    if (this.stopped) return
    this.pending.add(path)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const paths = [...this.pending].sort()
      this.pending.clear()
      this.timer = null
      this.opts.onExternalChange(paths)
    }, this.opts.debounceMs ?? DEBOUNCE_MS)
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.pending.clear()
    if (this.timer) clearTimeout(this.timer)
    await this.watcher?.close()
    this.watcher = null
  }
}

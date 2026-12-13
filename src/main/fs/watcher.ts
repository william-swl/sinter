import { readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { DELETED, InternalWrites, sha256 } from './internal-writes'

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

  async start(): Promise<void> {
    const { root } = this.opts
    this.watcher = watch(WATCHED_DIRS.map((d) => join(root, d)), {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 },
      ignored: (path) => path.split(sep).some((part) => part.startsWith('.') && part.length > 1)
    })
    const handle = (kind: 'change' | 'unlink') => (abs: string) => void this.onEvent(relative(root, abs).split(sep).join('/'), kind)
    this.watcher.on('add', handle('change')).on('change', handle('change')).on('unlink', handle('unlink'))
    await new Promise<void>((resolve) => this.watcher!.once('ready', () => resolve()))
  }

  private async onEvent(path: string, kind: 'change' | 'unlink'): Promise<void> {
    // R-FS-09: the app's own temporary files are never external edits.
    if (this.opts.internal.isTransient(path)) return
    let hash = DELETED
    if (kind === 'change') {
      try {
        hash = sha256(await readFile(join(this.opts.root, path)))
      } catch {
        hash = DELETED
      }
    }
    if (this.opts.internal.consume(path, hash)) return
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
    if (this.timer) clearTimeout(this.timer)
    await this.watcher?.close()
    this.watcher = null
  }
}

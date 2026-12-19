import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import writeFileAtomic from 'write-file-atomic'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { LogEvent } from '../../shared/schema'
import type { RecentWorkspace, WorkspaceView } from '../../shared/workspace'
import { displayPath, Workspace, type OpenOptions } from './workspace'

const RECENT_FILE = 'recent-workspaces.json'
const MAX_RECENT = 10

interface RecentRecord {
  root: string
  lastOpenedAt: string
}

export interface ManagerOptions {
  userDataDir: string
  onChange: (view: WorkspaceView | null) => void
  onLog?: (event: LogEvent) => void
  onExternal?: (paths: string[]) => void
  onOpened?: (ws: Workspace) => void | Promise<void>
  onClosing?: (ws: Workspace) => void | Promise<void>
  now?: () => Date
  lock?: OpenOptions['lock']
  global?: OpenOptions['global']
}

/** Tracks recent workspaces and keeps exactly one open at a time. */
export class WorkspaceManager {
  private ws: Workspace | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly opts: ManagerOptions) {}

  /** Why the last `reopenLast` opened nothing (a locked or unreadable folder), until the next try. */
  reopenError: unknown = null

  get current(): Workspace | null {
    return this.ws
  }

  private async readRecent(): Promise<RecentRecord[]> {
    try {
      const data = JSON.parse(await readFile(join(this.opts.userDataDir, RECENT_FILE), 'utf-8'))
      return Array.isArray(data) ? data.filter((r) => typeof r?.root === 'string' && typeof r?.lastOpenedAt === 'string') : []
    } catch {
      return []
    }
  }

  private async writeRecent(records: RecentRecord[]): Promise<void> {
    const path = join(this.opts.userDataDir, RECENT_FILE)
    await mkdir(dirname(path), { recursive: true })
    await writeFileAtomic(path, `${JSON.stringify(records.slice(0, MAX_RECENT), null, 2)}\n`)
  }

  async recent(): Promise<RecentWorkspace[]> {
    return Promise.all(
      (await this.readRecent()).map(async (r) => {
        const exists = await stat(r.root).then((s) => s.isDirectory(), () => false)
        const conceptCount = exists ? await readdir(join(r.root, 'concepts')).then((n) => n.filter((f) => f.endsWith('.md')).length, () => 0) : 0
        return { root: r.root, name: basename(r.root), displayPath: displayPath(r.root), exists, conceptCount, lastOpenedAt: r.lastOpenedAt }
      })
    )
  }

  async removeRecent(root: string): Promise<void> {
    // Serialized with open(): both read the list, change it and write it back.
    const run = async () => this.writeRecent((await this.readRecent()).filter((r) => r.root !== root))
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    await result
  }

  /**
   * Open `root` and make it the current workspace, closing the previous one only after the new one is really open (R-FS-12):
   * a folder that is locked, missing or broken leaves the workspace you are in exactly as it was. Opening the folder that is
   * already current just returns it. Calls are serialized.
   */
  open(root: string, { create = false } = {}): Promise<WorkspaceView> {
    const run = () => this.openNow(root, create, false)
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async openNow(root: string, create: boolean, recovering: boolean): Promise<WorkspaceView> {
    {
      if (!isAbsolute(root)) throw new Error('Workspace path must be absolute')
      if (this.ws && this.ws.root === root && !create) return this.ws.view()
      // Declared up front: Workspace.open already refreshes (and calls onChange) before it returns.
      let opened: Workspace | null = null
      const ws = await Workspace.open(root, {
        create,
        onChange: (view) => {
          if (opened && this.ws === opened) this.opts.onChange(view)
        },
        ...(this.opts.lock ? { lock: this.opts.lock } : {}),
        ...(this.opts.global ? { global: this.opts.global } : {}),
        ...(this.opts.onLog ? { onLog: this.opts.onLog } : {}),
        ...(this.opts.onExternal ? { onExternal: this.opts.onExternal } : {}),
        ...(this.opts.now ? { now: this.opts.now } : {})
      })
      opened = ws
      const previous = this.ws?.root ?? null
      // Switching straight from one workspace to the next does not announce "none" in between: that would flash the empty window.
      await this.closeCurrent(false)
      this.ws = ws
      try {
        await this.opts.onOpened?.(ws)
      } catch (e) {
        // A workspace whose services did not come up is not left half open (and is not remembered as recent).
        this.ws = null
        await Promise.resolve(this.opts.onClosing?.(ws)).catch(() => undefined)
        await ws.close().catch(() => undefined)
        // The workspace the person was in is brought back, so a new folder that fails to start does not drop them onto an empty window.
        if (previous && !recovering && previous !== root) {
          try {
            await this.openNow(previous, false, true)
          } catch {
            this.opts.onChange(null)
          }
        } else this.opts.onChange(null)
        throw e
      }
      const now = (this.opts.now?.() ?? new Date()).toISOString()
      // A recent list that cannot be written is only a missing convenience: it is logged, and the window still learns of the workspace.
      // (Written before the announcement, so the window's refresh of the list never reads it half way.)
      try {
        await this.writeRecent([{ root, lastOpenedAt: now }, ...(await this.readRecent()).filter((r) => r.root !== root)])
      } catch (e) {
        ws.logger.log('error.caught', { where: 'workspace.recent', error: e as Error })
      }
      this.opts.onChange(ws.view())
      return ws.view()
    }
  }

  /** Reopen the most recent workspace that still exists; failures (e.g. locked) leave no workspace open. */
  async reopenLast(): Promise<WorkspaceView | null> {
    const last = (await this.recent()).find((r) => r.exists)
    if (!last) return null
    try {
      this.reopenError = null
      return await this.open(last.root)
    } catch (e) {
      // Kept, not swallowed: the window asks why nothing was opened.
      this.reopenError = e
      return null
    }
  }

  private async closeCurrent(announce = true): Promise<void> {
    const ws = this.ws
    if (!ws) return
    this.ws = null
    await this.opts.onClosing?.(ws)
    await ws.close()
    if (announce) this.opts.onChange(null)
  }

  close(): Promise<void> {
    const run = () => this.closeCurrent()
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }
}

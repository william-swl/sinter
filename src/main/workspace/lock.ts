import { readFile, unlink, writeFile } from 'node:fs/promises'
import { hostname as osHostname } from 'node:os'
import { join } from 'node:path'

export const LOCK_FILE = '.workbench/lock'

export class WorkspaceLockedError extends Error {
  constructor(public readonly pid: number) {
    super('This workspace is already open in another Sinter window')
    this.name = 'WorkspaceLockedError'
  }
}

export interface LockDeps {
  pid?: number
  hostname?: string
  isAlive?: (pid: number) => boolean
  now?: () => Date
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** R-FS-03: hold `.workbench/lock`; refuse when a live process on this host holds it, take over stale locks. */
export async function acquireLock(root: string, deps: LockDeps = {}): Promise<void> {
  const pid = deps.pid ?? process.pid
  const host = deps.hostname ?? osHostname()
  const isAlive = deps.isAlive ?? processAlive
  const path = join(root, LOCK_FILE)
  const body = JSON.stringify({ pid, hostname: host, started_at: (deps.now?.() ?? new Date()).toISOString() })
  try {
    await writeFile(path, body, { flag: 'wx' })
    return
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  let holder: { pid?: unknown; hostname?: unknown } = {}
  try {
    holder = JSON.parse(await readFile(path, 'utf-8'))
  } catch {
    // Corrupt lock file: treat as stale.
  }
  if (typeof holder.pid === 'number' && holder.pid !== pid && holder.hostname === host && isAlive(holder.pid)) {
    throw new WorkspaceLockedError(holder.pid)
  }
  await writeFile(path, body)
}

export async function releaseLock(root: string): Promise<void> {
  await unlink(join(root, LOCK_FILE)).catch(() => undefined)
}

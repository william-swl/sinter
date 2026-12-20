import { readFile, unlink, writeFile } from 'node:fs/promises'
import writeFileAtomic from 'write-file-atomic'
import { hostname as osHostname } from 'node:os'
import { join } from 'node:path'

export const LOCK_FILE = '.workbench/lock'

export class WorkspaceLockedError extends Error {
  constructor(public readonly pid: number) {
    super('This workspace is already open in another Sinter window')
    this.name = 'WorkspaceLockedError'
  }
}

/** The lock was written on another computer (a synced folder): it is not taken over silently, since that computer may still have the workspace open. */
export class WorkspaceLockedElsewhereError extends Error {
  constructor(
    public readonly hostname: string,
    public readonly startedAt: string | null
  ) {
    super(`This workspace was opened on ${hostname}${startedAt ? ` since ${startedAt}` : ''}`)
    this.name = 'WorkspaceLockedElsewhereError'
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
  let holder: { pid?: unknown; hostname?: unknown; started_at?: unknown } = {}
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf-8'))
    if (parsed && typeof parsed === 'object') holder = parsed
  } catch {
    // Corrupt lock file: treat as stale.
  }
  // A lock from before host names were written is taken to be this computer's: its process is looked for here.
  if (typeof holder.hostname === 'string' && holder.hostname !== host) {
    throw new WorkspaceLockedElsewhereError(holder.hostname, typeof holder.started_at === 'string' ? holder.started_at : null)
  }
  if (typeof holder.pid === 'number' && holder.pid !== pid && (holder.hostname === host || holder.hostname === undefined) && isAlive(holder.pid)) {
    throw new WorkspaceLockedError(holder.pid)
  }
  // Replacing the file in one step means nobody ever reads half a lock.
  await writeFileAtomic(path, body)
  // Two instances may take over the same stale lock at once; the one whose write survived keeps it.
  const now = await readHolder(path)
  if (typeof now.pid === 'number' && (now.pid !== pid || (typeof now.hostname === 'string' && now.hostname !== host))) throw new WorkspaceLockedError(now.pid)
}

/** The lock's content, or an empty holder when it is missing or damaged. */
async function readHolder(path: string): Promise<{ pid?: unknown; hostname?: unknown }> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf-8'))
    return parsed && typeof parsed === 'object' ? (parsed as { pid?: unknown; hostname?: unknown }) : {}
  } catch {
    return {}
  }
}

/** Only the holder removes the lock: a lock another live process has taken over since is left alone. */
export async function releaseLock(root: string, deps: Pick<LockDeps, 'pid' | 'hostname'> = {}): Promise<void> {
  const path = join(root, LOCK_FILE)
  const holder = await readHolder(path)
  // Same PID on another computer (a synced folder) is not this process's lock.
  if (typeof holder.pid === 'number' && (holder.pid !== (deps.pid ?? process.pid) || (typeof holder.hostname === 'string' && holder.hostname !== (deps.hostname ?? osHostname())))) return
  await unlink(path).catch(() => undefined)
}

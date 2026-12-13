// @vitest-environment node
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG_YAML } from '../../../src/main/workspace/config'
import { acquireLock, LOCK_FILE, releaseLock, WorkspaceLockedError } from '../../../src/main/workspace/lock'
import { assertEmptyFolder, ensureSkeleton, FolderNotEmptyError, SKELETON } from '../../../src/main/workspace/skeleton'
import { tempDir, writeFiles } from '../helpers'

describe('workspace skeleton', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())
  const read = (rel: string) => readFile(join(dir, rel), 'utf-8')

  it('[R-FS-01] creates the full skeleton with documented initial content', async () => {
    await assertEmptyFolder(dir)
    const created = await ensureSkeleton(dir)
    expect(created.sort()).toEqual(SKELETON.map(([p]) => p).sort())
    expect(await read('.workbench/config.yaml')).toBe(DEFAULT_CONFIG_YAML)
    expect(await read('.workbench/queue.json')).toBe('[]\n')
    expect(JSON.parse(await read('.workbench/graph.json'))).toEqual({ nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } })
    expect(await read('.workbench/history/timeline.jsonl')).toBe('')
    expect(await read('INDEX.md')).toContain('_No concepts yet._')
    for (const d of ['raw', 'concepts', 'sessions', '.workbench/logs', '.workbench/raw_cache']) {
      expect((await stat(join(dir, d))).isDirectory()).toBe(true)
    }
  })

  it('[R-FS-01] refuses a non-empty folder but allows hidden files', async () => {
    await writeFiles(dir, { '.DS_Store': '', '.git/HEAD': 'ref' })
    await expect(assertEmptyFolder(dir)).resolves.toBeUndefined()
    await writeFiles(dir, { 'notes.md': 'hi' })
    await expect(assertEmptyFolder(dir)).rejects.toBeInstanceOf(FolderNotEmptyError)
  })

  it('[R-FS-02] opening an existing folder adds only what is missing', async () => {
    await writeFiles(dir, { '.workbench/config.yaml': 'custom: true\n', 'concepts/a.md': 'mine', 'INDEX.md': 'my index' })
    const created = await ensureSkeleton(dir)
    expect(created).not.toContain('.workbench/config.yaml')
    expect(created).toContain('.workbench/queue.json')
    expect(await read('.workbench/config.yaml')).toBe('custom: true\n')
    expect(await read('concepts/a.md')).toBe('mine')
    expect(await read('INDEX.md')).toBe('my index')
    expect(await ensureSkeleton(dir)).toEqual([])
  })
})

describe('single-instance lock', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    await ensureSkeleton(dir)
  })
  afterEach(() => cleanup())
  const alive = (pids: number[]) => (pid: number) => pids.includes(pid)

  it('[R-FS-03] creates the lock and releases it', async () => {
    await acquireLock(dir, { pid: 10, hostname: 'mac', now: () => new Date('2026-12-12T00:00:00Z') })
    expect(JSON.parse(await readFile(join(dir, LOCK_FILE), 'utf-8'))).toEqual({ pid: 10, hostname: 'mac', started_at: '2026-12-12T00:00:00.000Z' })
    await releaseLock(dir, { pid: 10 })
    await expect(stat(join(dir, LOCK_FILE))).rejects.toThrow()
  })

  it('[R-FS-03] releasing never removes a lock that another process has taken over since', async () => {
    await acquireLock(dir, { pid: 10, hostname: 'mac' })
    await acquireLock(dir, { pid: 20, hostname: 'mac', isAlive: alive([20]) })
    await releaseLock(dir, { pid: 10 })
    expect(JSON.parse(await readFile(join(dir, LOCK_FILE), 'utf-8')).pid).toBe(20)
    await releaseLock(dir, { pid: 20 })
    await expect(stat(join(dir, LOCK_FILE))).rejects.toThrow()
  })

  it('[R-FS-03] refuses when a live process on the same host holds it', async () => {
    await acquireLock(dir, { pid: 10, hostname: 'mac' })
    await expect(acquireLock(dir, { pid: 20, hostname: 'mac', isAlive: alive([10, 20]) })).rejects.toBeInstanceOf(WorkspaceLockedError)
  })

  it('[R-FS-03] takes over stale, foreign-host, own and corrupt locks', async () => {
    await acquireLock(dir, { pid: 10, hostname: 'mac' })
    await expect(acquireLock(dir, { pid: 20, hostname: 'mac', isAlive: alive([20]) })).resolves.toBeUndefined()
    await expect(acquireLock(dir, { pid: 30, hostname: 'other', isAlive: alive([20, 30]) })).resolves.toBeUndefined()
    await expect(acquireLock(dir, { pid: 30, hostname: 'mac', isAlive: alive([30]) })).resolves.toBeUndefined()
    await writeFiles(dir, { [LOCK_FILE]: '{not json' })
    await expect(acquireLock(dir, { pid: 40, hostname: 'mac', isAlive: alive([40]) })).resolves.toBeUndefined()
  })
})

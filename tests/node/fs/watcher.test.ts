// @vitest-environment node
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { WorkspaceWatcher } from '../../../src/main/fs/watcher'
import { Writer } from '../../../src/main/fs/writer'
import { eventually, tempDir } from '../helpers'

describe('workspace watcher', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let internal: InternalWrites
  let writer: Writer
  let watcher: WorkspaceWatcher
  let batches: string[][]

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    for (const d of ['concepts', 'raw', 'sessions']) await mkdir(join(dir, d))
    internal = new InternalWrites()
    writer = new Writer(dir, internal)
    batches = []
    watcher = new WorkspaceWatcher({ root: dir, internal, debounceMs: 400, onExternalChange: (p) => batches.push(p) })
    await watcher.start()
    // fsevents can drop events for files created the instant 'ready' fires.
    await new Promise((r) => setTimeout(r, 300))
  })
  afterEach(async () => {
    await watcher.stop()
    await cleanup()
  })

  const settle = () => new Promise((r) => setTimeout(r, 700))

  it('[R-FS-09] an event that finishes being read after stop() reports nothing', async () => {
    await watcher.stop()
    await (watcher as unknown as { onEvent(p: string, k: 'change'): Promise<void> }).onEvent('concepts/a.md', 'change')
    await new Promise((r) => setTimeout(r, 600))
    expect(batches).toEqual([])
  })

  it('[R-FS-09] external edits are debounced into one batch', async () => {
    await writeFile(join(dir, 'concepts/a.md'), 'a')
    await writeFile(join(dir, 'raw/paper.md'), 'p')
    await eventually(() => expect(batches.flat().sort()).toEqual(['concepts/a.md', 'raw/paper.md']))
    expect(batches).toHaveLength(1)
  })

  it('[R-FS-09] a workspace below a hidden parent directory is still watched, while hidden folders inside it are not', async () => {
    const { mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const hidden = join(await mkdtemp(join(tmpdir(), 'sinter-hidden-')), '.local', 'ws')
    await mkdir(join(hidden, 'concepts'), { recursive: true })
    await mkdir(join(hidden, 'concepts/.obsidian'))
    const seen: string[][] = []
    const w = new WorkspaceWatcher({ root: hidden, internal: new InternalWrites(), debounceMs: 100, onExternalChange: (p) => seen.push(p) })
    await w.start()
    // fsevents can drop events for files created the instant 'ready' fires.
    await new Promise((r) => setTimeout(r, 300))
    try {
      await writeFile(join(hidden, 'concepts/.obsidian/state.json'), '{}')
      await writeFile(join(hidden, 'concepts/a.md'), 'a')
      await eventually(() => expect(seen.flat()).toEqual(['concepts/a.md']))
    } finally {
      await w.stop()
    }
  })

  it('[R-FS-09] app writes through the Writer do not echo back', async () => {
    await writer.commit([{ path: 'concepts/a.md', content: 'from app' }], { actor: 'system', reason: 'test' })
    await settle()
    expect(batches).toEqual([])
  })

  it('[R-FS-09] an external edit right after an app write is still reported', async () => {
    await writer.commit([{ path: 'concepts/a.md', content: 'from app' }], { actor: 'system', reason: 'test' })
    await settle()
    await writeFile(join(dir, 'concepts/a.md'), 'from obsidian')
    await eventually(() => expect(batches).toEqual([['concepts/a.md']]))
  })

  it('[R-FS-09] the temporary file of an atomic write is not reported', async () => {
    // The temporary file stays long enough for the watcher to see it and for the debounce window to pass.
    const slow = new Writer(dir, internal, () => {}, async (abs, content, opts) => {
      const tmp = `${abs}.4242`
      await writeFile(tmp, content)
      opts?.tmpfileCreated?.(tmp)
      await new Promise((r) => setTimeout(r, 400))
      await rename(tmp, abs)
    })
    await slow.commit([{ path: 'concepts/a.md', content: 'from app' }], { actor: 'system', reason: 'test' })
    await settle()
    expect(batches).toEqual([])
  })

  it('[R-FS-09] a file that only looks like a temporary name is still an external edit', async () => {
    await writeFile(join(dir, 'concepts/a.md.4242'), 'from outside')
    await eventually(() => expect(batches).toEqual([['concepts/a.md.4242']]))
  })

  it('[R-FS-09] external deletes are reported, app deletes are not', async () => {
    await writer.commit([{ path: 'concepts/a.md', content: 'x' }, { path: 'concepts/b.md', content: 'y' }], { actor: 'system', reason: 'seed' })
    await settle()
    await writer.commit([{ path: 'concepts/a.md', content: null }], { actor: 'user', reason: 'delete' })
    await settle()
    expect(batches).toEqual([])
    const { rm } = await import('node:fs/promises')
    await rm(join(dir, 'concepts/b.md'))
    await eventually(() => expect(batches).toEqual([['concepts/b.md']]))
  })
})

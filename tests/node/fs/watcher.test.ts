// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises'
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
    watcher = new WorkspaceWatcher({ root: dir, internal, debounceMs: 200, onExternalChange: (p) => batches.push(p) })
    await watcher.start()
  })
  afterEach(async () => {
    await watcher.stop()
    await cleanup()
  })

  const settle = () => new Promise((r) => setTimeout(r, 700))

  it('[R-FS-09] external edits are debounced into one batch', async () => {
    await writeFile(join(dir, 'concepts/a.md'), 'a')
    await writeFile(join(dir, 'raw/paper.md'), 'p')
    await eventually(() => expect(batches.flat().sort()).toEqual(['concepts/a.md', 'raw/paper.md']))
    expect(batches).toHaveLength(1)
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

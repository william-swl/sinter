// @vitest-environment node
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DELETED, InternalWrites, sha256 } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { HISTORY_DIR, listTimeline, TIMELINE_FILE } from '../../../src/main/history/snapshots'
import { withTrace } from '../../../src/main/observability/trace'
import { tempDir, writeFiles } from '../helpers'

describe('snapshots and the writer', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let internal: InternalWrites
  let committed: string[][]
  let writer: Writer
  const read = (rel: string) => readFile(join(dir, rel), 'utf-8')
  const exists = (rel: string) => stat(join(dir, rel)).then(() => true, () => false)

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    internal = new InternalWrites()
    committed = []
    writer = new Writer(dir, internal, (paths) => committed.push(paths))
  })
  afterEach(() => cleanup())

  it('[R-SNAP-01] a file that cannot be inspected is an error, never recorded as absent (a restore would delete it)', async () => {
    await writeFiles(dir, { 'concepts/blocker': 'a file, not a folder' })
    await expect(writer.commit([{ path: 'concepts/blocker/x.md', content: 'x' }], { actor: 'system', reason: 'x' }, { forceSnapshot: true })).rejects.toThrow()
    expect(await exists(TIMELINE_FILE)).toBe(false)
  })

  it('[R-SNAP-04] a commit of several files that fails part-way puts the earlier files back and reports them', async () => {
    await writeFiles(dir, { 'concepts/a.md': 'old a', 'concepts/b.md': 'old b' })
    let n = 0
    const flaky = new Writer(dir, internal, (paths) => committed.push(paths), async (abs, content) => {
      if (++n === 3) throw new Error('disk full')
      await writeFile(abs, content)
    })
    await expect(
      flaky.commit(
        [
          { path: 'concepts/a.md', content: 'new a' },
          { path: 'concepts/c.md', content: 'new c' },
          { path: 'concepts/b.md', content: 'new b' }
        ],
        { actor: 'system', reason: 'x' }
      )
    ).rejects.toThrow('disk full')
    expect(await read('concepts/a.md')).toBe('old a')
    expect(await read('concepts/b.md')).toBe('old b')
    expect(await exists('concepts/c.md')).toBe(false)
    // Only what was really written (and put back) is announced; the file that failed was never touched.
    expect(committed.at(-1)).toEqual(['concepts/a.md', 'concepts/c.md'])
  })

  it('[R-SNAP-01] stores pre-change copies, records absent files and the trace id', async () => {
    await writeFiles(dir, { 'concepts/a.md': 'old a' })
    const entry = await withTrace(
      () => writer.commit([{ path: 'concepts/a.md', content: 'new a' }, { path: 'concepts/b.md', content: 'new b' }], { actor: 'system', reason: 'compile' }),
      'tr_x'
    )
    expect(entry).toMatchObject({ actor: 'system', reason: 'compile', affected_files: ['concepts/a.md'], absent: ['concepts/b.md'], trace_id: 'tr_x' })
    expect(entry!.snapshot_id).toMatch(/^snap_[0-9A-Z]{26}$/)
    expect(await read(`${HISTORY_DIR}/${entry!.snapshot_id}/concepts/a.md`)).toBe('old a')
    expect(await read('concepts/a.md')).toBe('new a')
    expect(await listTimeline(dir)).toEqual([entry])
  })

  it('[R-FS-08] only knowledge files are snapshotted; state and derived files are written without one', async () => {
    const entry = await writer.commit(
      [
        { path: 'concepts/a.md', content: 'A' },
        { path: '.workbench/graph.json', content: '{}' },
        { path: '.workbench/queue.json', content: '[]' },
        { path: 'sessions/sess_1.md', content: 's' },
        { path: 'INDEX.md', content: '# INDEX' }
      ],
      { actor: 'system', reason: 'mixed' }
    )
    expect(entry!.absent).toEqual(['.workbench/graph.json', 'concepts/a.md'])
    const stateOnly = await writer.commit([{ path: '.workbench/queue.json', content: '[1]' }], { actor: 'system', reason: 'queue' })
    expect(stateOnly).toBeNull()
    expect(await read('.workbench/queue.json')).toBe('[1]')
  })

  it('[R-FS-08] registers every write and delete, skips snapshots for INDEX.md, then notifies', async () => {
    await writeFiles(dir, { 'concepts/gone.md': 'x' })
    await writer.commit([{ path: 'concepts/a.md', content: 'A' }, { path: 'concepts/gone.md', content: null }], { actor: 'user', reason: 'edit' })
    expect(internal.consume('concepts/a.md', sha256('A'))).toBe(true)
    expect(internal.consume('concepts/gone.md', DELETED)).toBe(true)
    expect(internal.consume('concepts/a.md', sha256('A'))).toBe(false)

    const entry = await writer.commit([{ path: 'INDEX.md', content: '# INDEX\n' }], { actor: 'system', reason: 'project' })
    expect(entry).toBeNull()
    expect(await listTimeline(dir)).toHaveLength(1)
    expect(committed).toEqual([['concepts/a.md', 'concepts/gone.md'], ['INDEX.md']])
  })

  it('[R-SNAP-02] a rollback snapshots the current state first, so it can be undone', async () => {
    await writeFiles(dir, { 'concepts/a.md': 'v1' })
    const s1 = await writer.commit([{ path: 'concepts/a.md', content: 'v2' }], { actor: 'system', reason: 'compile' })
    const undo = await writer.restore(s1!.snapshot_id)
    expect(await read('concepts/a.md')).toBe('v1')
    expect(undo).toMatchObject({ actor: 'user', reason: `rollback to ${s1!.snapshot_id}` })
    await writer.restore(undo.snapshot_id)
    expect(await read('concepts/a.md')).toBe('v2')
  })

  it('[R-SNAP-03] rollback restores modified files and deletes files that did not exist', async () => {
    await writeFiles(dir, { 'concepts/a.md': 'orig', 'concepts/c.md': 'to delete' })
    const s = await writer.commit(
      [{ path: 'concepts/a.md', content: 'changed' }, { path: 'concepts/b.md', content: 'created' }, { path: 'concepts/c.md', content: null }],
      { actor: 'system', reason: 'kickoff' }
    )
    await writer.restore(s!.snapshot_id)
    expect(await read('concepts/a.md')).toBe('orig')
    expect(await exists('concepts/b.md')).toBe(false)
    expect(await read('concepts/c.md')).toBe('to delete')
  })

  it('[R-SNAP-04] concurrent commits run in call order', async () => {
    const results = await Promise.all([
      writer.commit([{ path: 'concepts/a.md', content: 'first' }], { actor: 'system', reason: '1' }),
      writer.commit([{ path: 'concepts/a.md', content: 'second' }], { actor: 'user', reason: '2' })
    ])
    expect(await read('concepts/a.md')).toBe('second')
    expect(results[1]!.affected_files).toEqual(['concepts/a.md'])
    expect(await read(`${HISTORY_DIR}/${results[1]!.snapshot_id}/concepts/a.md`)).toBe('first')
    expect((await listTimeline(dir)).map((e) => e.reason)).toEqual(['2', '1'])
  })

  it('[R-SNAP-04] a failing commit does not block later ones', async () => {
    await expect(writer.restore('snap_00000000000000000000000000')).rejects.toThrow(/Unknown snapshot/)
    await expect(writer.commit([{ path: 'concepts/a.md', content: 'ok' }], { actor: 'user', reason: 'after' })).resolves.toBeTruthy()
  })

  it('[R-SNAP-05] lists newest first and skips corrupt lines', async () => {
    await writer.commit([{ path: 'concepts/a.md', content: '1' }], { actor: 'system', reason: 'one' })
    await appendFile(join(dir, TIMELINE_FILE), 'not json\n{"snapshot_id":"bad"}\n')
    await writer.commit([{ path: 'concepts/a.md', content: '2' }], { actor: 'system', reason: 'two' })
    expect((await listTimeline(dir)).map((e) => e.reason)).toEqual(['two', 'one'])
  })

  it('[R-SNAP-05] no timeline yet is an empty history, but a timeline that cannot be read is an error', async () => {
    expect(await listTimeline(dir)).toEqual([])
    await mkdir(join(dir, TIMELINE_FILE), { recursive: true })
    await expect(listTimeline(dir)).rejects.toThrow()
  })

  it('[R-SNAP-05] a timeline larger than one read block comes back whole and newest first, multi-byte text intact, and a limit stops early', async () => {
    await mkdir(join(dir, '.workbench/history'), { recursive: true })
    const line = (n: number) =>
      JSON.stringify({ snapshot_id: `snap_${String(n).padStart(26, '0')}`, ts: '2026-12-01T00:00:00.000Z', actor: 'user', reason: `r${n} ${'汉字'.repeat(300)}`, affected_files: [], absent: [] })
    await appendFile(join(dir, TIMELINE_FILE), `${Array.from({ length: 200 }, (_, i) => line(i + 1)).join('\n')}\n`)
    const all = await listTimeline(dir)
    expect(all).toHaveLength(200)
    expect(all[0]!.reason.startsWith('r200 ')).toBe(true)
    expect(all.at(-1)!.reason.startsWith('r1 ')).toBe(true)
    expect(all.every((e) => e.reason.endsWith('汉字'))).toBe(true)
    expect((await listTimeline(dir, 3)).map((e) => e.reason.split(' ')[0])).toEqual(['r200', 'r199', 'r198'])
  })
})

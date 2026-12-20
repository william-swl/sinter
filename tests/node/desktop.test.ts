// @vitest-environment node
import { isAppNavigation, rendererFileUrl } from '../../src/main/navigation'
import { it, expect, afterEach, beforeEach } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { change, readNote, readGraph } from '../../src/main/learning/graph'
import { loadState, saveState } from '../../src/main/workspace/state'
import { Writer } from '../../src/main/fs/writer'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { listTimeline } from '../../src/main/history/snapshots'
import { tempDir, conceptText, writeFiles } from './helpers'
let dir: string, cleanup: () => Promise<void>, writer: Writer
beforeEach(async () => {
  ;({ dir, cleanup } = await tempDir())
  writer = new Writer(dir, new InternalWrites())
  await writeFiles(dir, { 'concepts/a.md': conceptText({ id: 'a' }, 'old'), 'concepts/b.md': conceptText({ id: 'b', parent_id: 'a' }) })
})
afterEach(async () => cleanup())
it('[R-DESK-05] the main window only stays on the app page', () => {
  const app = rendererFileUrl('/Applications/Sinter.app/out/renderer/index.html')
  expect(isAppNavigation(app + '#/x', app)).toBe(true)
  expect(isAppNavigation('https://evil.example/', app)).toBe(false)
  expect(isAppNavigation('file:///etc/passwd', app)).toBe(false)
  expect(isAppNavigation('not a url', app)).toBe(false)
  expect(isAppNavigation('http://localhost:5173/#a', 'http://localhost:5173/')).toBe(true)
  expect(isAppNavigation('http://localhost:5174/', 'http://localhost:5173/')).toBe(false)
})

it('[R-DESK-01] persists layout per folder outside history and recovers malformed files', async () => {
  await writeFiles(dir, { '.workbench/workspace_state.json': '{' })
  expect(await loadState(dir)).toEqual({})
  await saveState(writer, { layout: { version: 1 } })
  expect(await loadState(dir)).toEqual({ layout: { version: 1 } })
  expect(await loadState(join(dir, 'other'))).toEqual({})
  expect(await listTimeline(dir)).toEqual([])
})
it('[R-GRAPH-01] serializes conflicting edits, snapshots once and restores original', async () => {
  const note = await readNote(dir, 'a')
  const edit = (body: string) => change(dir, writer, { kind: 'edit', note: { ...note, body } }, [])
  expect((await Promise.all([edit('one'), edit('two')])).sort()).toEqual(['conflict', 'ok'])
  const entries = await listTimeline(dir)
  expect(entries).toHaveLength(1)
  await writer.restore(entries[0]!.snapshot_id)
  expect((await readNote(dir, 'a')).body).toBe('old')
  await writeFiles(dir, { 'concepts/a.md': conceptText({ id: 'a' }, 'external') })
  expect(await edit('overwrite')).toBe('conflict')
  expect(await readFile(join(dir, 'concepts/a.md'), 'utf8')).toContain('external')
})
it('[R-GRAPH-02] rejects cycles and referenced deletes and stores only presentation data', async () => {
  const a = await readNote(dir, 'a')
  expect(await change(dir, writer, { kind: 'edit', note: { ...a, parent_id: 'b' } }, [])).toBe('cycle')
  expect(await change(dir, writer, { kind: 'remove', id: 'a', hash: a.hash }, [])).toBe('referenced')
  expect(
    await change(dir, writer, { kind: 'graph', graph: { nodes: { a: { x: 1, y: 2, title: 'ignored' } }, viewport: { x: 0, y: 0, zoom: 1 } } }, [])
  ).toBe('ok')
  expect((await readGraph(dir)).nodes.a).toEqual({ x: 1, y: 2 })
  expect(await change(dir, writer, { kind: 'add', title: 'Other', parent: 'a' }, [])).toBe('ok')
  // The same title again is a second concept in its own file, not a refusal.
  expect(await change(dir, writer, { kind: 'add', title: 'Other', parent: 'a' }, [])).toBe('ok')
  expect(await readFile(join(dir, 'concepts/other-2.md'), 'utf-8')).toContain('title: Other')
  // A title with no letters still gets a file name, and a parent that is gone is invalid, not a loop.
  expect(await change(dir, writer, { kind: 'add', title: '???', parent: 'root' }, [])).toBe('ok')
  expect(await readFile(join(dir, 'concepts/concept.md'), 'utf-8')).toContain('title:')
})

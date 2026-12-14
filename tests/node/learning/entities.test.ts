// @vitest-environment node
import { readFile, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites, sha256 } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { deleteClaim, deleteRaw } from '../../../src/main/learning/entities'
import { QueueStore } from '../../../src/main/learning/queue-store'
import { claimText, tempDir, writeFiles } from '../helpers'

const exists = (p: string) => stat(p).then(() => true, () => false)
const meta = (over: Record<string, unknown>) => ({ id: 'abc', source: 'raw/a.md', aliases: [], sha256: 'x', kind: 'text', mode: 'plain', title: 'A', vision_pages: [], page_routes: [], chunks: [], parser_version: 2, sections: [], kickoff_done: true, created_at: '2026-12-14', ...over })

describe('deleting a claim and a raw file', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
  })
  afterEach(() => cleanup())
  let trashed: string[]
  const trash = async (abs: string) => {
    trashed.push(abs)
    await rm(abs)
  }
  beforeEach(() => {
    trashed = []
  })

  it('[R-DESK-15] a claim goes with its audit and impact records, the other claim stays, and History can bring it back', async () => {
    const text = claimText({ id: 'cl_9' })
    await writeFiles(dir, { 'claims/knobs.md': text, 'claims/other.md': claimText({ id: 'cl_8' }), '.workbench/audits/cl_9.json': '{}', '.workbench/impacts/cl_9.json': '{}' })
    const queue = new QueueStore(dir, writer)
    const { item } = await queue.add({ question: 'Is it?', source: 'claim_challenge', source_ref: { type: 'claim', id_or_url: 'cl_9', excerpt: '' } })
    expect(await deleteClaim({ root: dir, writer, queue }, { id: 'cl_9', hash: 'stale' })).toBe('conflict')
    expect(await deleteClaim({ root: dir, writer, queue }, { id: 'cl_9', hash: sha256(text) })).toBe('ok')
    expect(await exists(join(dir, 'claims/knobs.md'))).toBe(false)
    expect(await exists(join(dir, '.workbench/audits/cl_9.json'))).toBe(false)
    expect(await exists(join(dir, '.workbench/impacts/cl_9.json'))).toBe(false)
    expect(await exists(join(dir, 'claims/other.md'))).toBe(true)
    expect(queue.get(item.id)?.archived).toBe(true)
    expect(await deleteClaim({ root: dir, writer, queue }, { id: 'cl_9', hash: sha256(text) })).toBe('conflict')
    const timeline = (await readFile(join(dir, '.workbench/history/timeline.jsonl'), 'utf-8')).trim().split('\n')
    const last = JSON.parse(timeline.at(-1)!) as { snapshot_id: string; affected_files: string[] }
    expect(last.affected_files).toContain('claims/knobs.md')
    await writer.restore(last.snapshot_id)
    expect(await readFile(join(dir, 'claims/knobs.md'), 'utf-8')).toBe(text)
  })

  it('[R-DESK-15] a raw file takes its cache and judgement with it; the notes that cite it are left as written', async () => {
    await writeFiles(dir, {
      'raw/a.md': 'alpha',
      '.workbench/raw_cache/abc/meta.json': JSON.stringify(meta({})),
      '.workbench/raw_cache/abc/text.md': 'alpha',
      '.workbench/raw_cache/abc/pages-v2/p-1.png': 'png',
      '.workbench/source_judgements.json': JSON.stringify({ version: 1, items: { abc: { tier: 'primary', updated_at: 't' }, other: { tier: 'secondary', updated_at: 't' } } }),
      'concepts/kih.md': '---\nid: c_01\nrelated_raw: [raw/a.md]\n---\nbody\n'
    })
    await deleteRaw({ root: dir, writer, trash }, 'raw/a.md')
    expect(trashed).toEqual([join(dir, 'raw/a.md')])
    expect(await exists(join(dir, 'raw/a.md'))).toBe(false)
    expect(await exists(join(dir, '.workbench/raw_cache/abc'))).toBe(false)
    const judgements = JSON.parse(await readFile(join(dir, '.workbench/source_judgements.json'), 'utf-8')) as { items: Record<string, unknown> }
    expect(Object.keys(judgements.items)).toEqual(['other'])
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf-8')).toContain('related_raw: [raw/a.md]')
    await expect(deleteRaw({ root: dir, writer, trash }, 'raw/a.md')).rejects.toThrow('already gone')
    await expect(deleteRaw({ root: dir, writer, trash }, '../x')).rejects.toThrow('inside raw/')
  })

  it('[R-DESK-15] a file whose content is shared with another name only gives up its own name', async () => {
    await writeFiles(dir, { 'raw/a.md': 'alpha', 'raw/b.md': 'alpha', '.workbench/raw_cache/abc/meta.json': JSON.stringify(meta({ aliases: ['raw/b.md'] })), '.workbench/raw_cache/abc/text.md': 'alpha' })
    await deleteRaw({ root: dir, writer, trash }, 'raw/a.md')
    const kept = JSON.parse(await readFile(join(dir, '.workbench/raw_cache/abc/meta.json'), 'utf-8')) as { source: string; aliases: string[] }
    expect(kept).toMatchObject({ source: 'raw/b.md', aliases: [] })
    expect(await readdir(join(dir, '.workbench/raw_cache/abc'))).toContain('text.md')
    expect(await exists(join(dir, 'raw/b.md'))).toBe(true)
  })

  it('[R-DESK-15] when the Trash cannot take the file, or there is none, nothing is deleted — not the file, not its cache', async () => {
    await writeFiles(dir, { 'raw/a.md': 'alpha', '.workbench/raw_cache/abc/meta.json': JSON.stringify(meta({})), '.workbench/raw_cache/abc/text.md': 'alpha' })
    await expect(deleteRaw({ root: dir, writer, trash: async () => Promise.reject(new Error('no trash on this volume')) }, 'raw/a.md')).rejects.toThrow('nothing was deleted')
    await expect(deleteRaw({ root: dir, writer }, 'raw/a.md')).rejects.toThrow('not available')
    expect(await exists(join(dir, 'raw/a.md'))).toBe(true)
    expect(await exists(join(dir, '.workbench/raw_cache/abc/text.md'))).toBe(true)
  })
})

// @vitest-environment node
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RawCacheMeta } from '../../../src/shared/schema'
import type { IngestStatus } from '../../../src/shared/workspace'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { listMetas, RAW_CACHE_DIR } from '../../../src/main/ingest/cache'
import { IngestPipeline, splitVisionReply, uniqueRawName } from '../../../src/main/ingest/pipeline'
import { makePdf, textPage } from '../../fixtures/make-pdf'
import { fakeRouter, tempDir, writeFiles, type Script } from '../helpers'

describe('ingest pipeline', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let statuses: IngestStatus[][]
  let kickoffs: { meta: RawCacheMeta; text: string }[]
  let kickoffError: Error | null
  let indexed: number

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    statuses = []
    kickoffs = []
    kickoffError = null
    indexed = 0
  })
  afterEach(() => cleanup())

  function pipeline(scripts: Parameters<typeof fakeRouter>[0] = {}) {
    const { router, calls } = fakeRouter(scripts)
    const p = new IngestPipeline({
      root: dir,
      writer: new Writer(dir, new InternalWrites()),
      router: () => router,
      kickoff: async (meta, text) => {
        if (kickoffError) throw kickoffError
        kickoffs.push({ meta, text })
      },
      onStatus: (s) => statuses.push(s),
      onIndexed: () => indexed++,
      now: () => new Date('2026-12-12T08:00:00Z')
    })
    return { p, calls }
  }

  const summaries: Script = (req) => {
    const ids = [...String(req.messages[0]!.content).matchAll(/\[(s\d+)\]/g)].map((m) => m[1])
    return JSON.stringify({ summaries: ids.map((id) => ({ id, summary: `Summary of ${id}` })) })
  }

  it('[R-ING-09] writes meta.json and text.md with sections and summaries, then kicks off', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# KiH\nheavy chains\n## Light chains\nmispairing\n' })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({
      source: 'raw/notes.md',
      aliases: [],
      kind: 'text',
      mode: 'plain',
      title: 'notes.md',
      kickoff_done: true,
      created_at: '2026-12-12T08:00:00.000Z',
      sections: [
        { id: 's1', title: 'KiH', summary: 'Summary of s1' },
        { id: 's2', title: 'Light chains', summary: 'Summary of s2' }
      ]
    })
    expect(meta!.id).toBe(meta!.sha256.slice(0, 16))
    expect(await readFile(join(dir, RAW_CACHE_DIR, meta!.id, 'text.md'), 'utf-8')).toBe('# KiH\nheavy chains\n## Light chains\nmispairing\n')
    expect(kickoffs).toHaveLength(1)
    expect(statuses.map((s) => s[0]?.state ?? 'done')).toEqual(['queued', 'parsing', 'summarizing', 'kickoff', 'done'])
    expect(indexed).toBe(1)
  })

  it('[R-ING-02] identical content under a new name reuses the cache and does not kick off again', async () => {
    await writeFiles(dir, { 'raw/a.md': '# Same\nbody', 'raw/b.md': '# Same\nbody' })
    const { p, calls } = pipeline({ raw_router: summaries })
    p.enqueue('raw/a.md')
    p.enqueue('raw/b.md')
    await p.whenIdle()
    const metas = await listMetas(dir)
    expect(metas).toHaveLength(1)
    expect(metas[0]!.aliases).toEqual(['raw/b.md'])
    expect(kickoffs).toHaveLength(1)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(1)
  })

  it('[R-ING-08] summary failures fall back to the first 200 characters', async () => {
    await writeFiles(dir, { 'raw/long.md': `# One\n${'word '.repeat(100)}` })
    const { p } = pipeline({ raw_router: () => 'not json' })
    p.enqueue('raw/long.md')
    await p.whenIdle()
    const [meta] = await listMetas(dir)
    expect(meta!.sections[0]!.summary).toBe(`# One ${'word '.repeat(100)}`.trim().slice(0, 200))
  })

  it('[R-ING-07] renders scanned pages, transcribes them four at a time and reuses images on retry', async () => {
    const pdf = makePdf([textPage('Introduction', 18), [], [], [], [], [], textPage('Methods', 18), textPage('Results', 18), textPage('Discussion', 18), textPage('Refs', 18)])
    await writeFiles(dir, {})
    await writeFile(join(dir, 'scan.pdf'), pdf)
    await import('node:fs/promises').then((fs) => fs.mkdir(join(dir, 'raw'), { recursive: true }))
    await writeFile(join(dir, 'raw/scan.pdf'), pdf)
    let fail = true
    const vision: Script = (req) => {
      if (fail) throw new Error('vision down')
      const pages = String((req.messages[0]!.content as { type: string; text?: string }[])[0]!.text).match(/\d+/g)!.map(Number)
      return pages.map((n) => `<!-- page ${n} -->\n# Figure page ${n}\ntranscribed ${n}`).join('\n')
    }
    const { p, calls } = pipeline({ pdf_vision: vision, raw_router: summaries })
    p.enqueue('raw/scan.pdf')
    await p.whenIdle()
    expect(statuses.at(-1)![0]).toMatchObject({ file: 'raw/scan.pdf', state: 'failed', problem: { kind: 'unreadable', message: 'vision down' } })
    expect(await listMetas(dir)).toEqual([])
    expect(kickoffs).toEqual([])
    const [cacheId] = await readdir(join(dir, RAW_CACHE_DIR))
    const pagesDir = join(dir, RAW_CACHE_DIR, cacheId!, 'pages')
    expect((await readdir(pagesDir)).sort()).toEqual(['p-1.png', 'p-10.png', 'p-2.png', 'p-3.png', 'p-4.png', 'p-5.png', 'p-6.png', 'p-7.png', 'p-8.png', 'p-9.png'])
    const firstRender = (await stat(join(pagesDir, 'p-2.png'))).mtimeMs

    // 5 of 10 pages lack text → whole document goes to vision (R-ING-06), in batches of 4.
    fail = false
    calls.length = 0
    p.enqueue('raw/scan.pdf')
    await p.whenIdle()
    const visionCalls = calls.filter((c) => c.taskType === 'pdf_vision')
    expect(visionCalls.map((c) => (c.messages[0]!.content as unknown[]).length - 1)).toEqual([4, 4, 2])
    expect((await stat(join(pagesDir, 'p-2.png'))).mtimeMs).toBe(firstRender)
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ mode: 'vision', pages: 10, vision_pages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })
    expect(meta!.sections.map((s) => s.title).slice(0, 3)).toEqual(['Figure page 1', 'Figure page 2', 'Figure page 3'])
    expect(statuses.flat().some((s) => s.state === 'vision' && s.progress?.done === 8 && s.progress.total === 10)).toBe(true)
  })

  it('[R-ING-07] vision replies without page markers belong to the first page of the batch', () => {
    expect(splitVisionReply('just text', [5, 6])).toEqual(new Map([[5, 'just text'], [6, '']]))
    expect(splitVisionReply('<!-- page 6 -->b\n<!-- page 5 -->a\n<!-- page 9 -->x', [5, 6])).toEqual(new Map([[5, 'a'], [6, 'b']]))
  })

  it('[R-ING-11] unsupported files and kickoff failures are marked failed without a cache entry; retry works', async () => {
    await writeFiles(dir, { 'raw/slides.key': 'binary', 'raw/ok.md': '# Ok\nbody' })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/slides.key')
    await p.whenIdle()
    expect(p.list()).toEqual([{ file: 'raw/slides.key', state: 'failed', problem: { kind: 'unsupported', ext: '.key' } }])

    kickoffError = new Error('model said no')
    p.enqueue('raw/ok.md')
    await p.whenIdle()
    expect(p.list().find((s) => s.file === 'raw/ok.md')).toMatchObject({ state: 'failed' })
    expect((await listMetas(dir))[0]!.kickoff_done).toBe(false)
    kickoffError = null
    p.enqueue('raw/ok.md')
    await p.whenIdle()
    expect(p.list().find((s) => s.file === 'raw/ok.md')).toBeUndefined()
    expect((await listMetas(dir))[0]!.kickoff_done).toBe(true)
  })

  it('[R-ING-10] imported files get unique names and are processed one at a time in order', async () => {
    await writeFiles(dir, { 'raw/paper.md': 'existing', 'outside/paper.md': '# A\nx', 'outside/other.md': '# B\ny' })
    expect(await uniqueRawName(dir, 'paper.md')).toBe('raw/paper (2).md')
    const order: string[] = []
    const { p } = pipeline({
      raw_router: async (req) => {
        order.push(String(req.messages[0]!.content).split('\n')[0]!)
        await new Promise((r) => setTimeout(r, 5))
        return summaries(req)
      }
    })
    const added = await p.importFiles([join(dir, 'outside/paper.md'), join(dir, 'outside/other.md')])
    expect(added).toEqual(['raw/paper (2).md', 'raw/other.md'])
    await p.whenIdle()
    expect(order).toEqual(['Document: paper (2).md', 'Document: other.md'])
    expect(await readFile(join(dir, 'raw/paper (2).md'), 'utf-8')).toBe('# A\nx')
  })
})

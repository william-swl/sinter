// @vitest-environment node
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RawCacheMeta } from '../../../src/shared/schema'
import type { IngestStatus } from '../../../src/shared/workspace'
import { InternalWrites, sha256 } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import type { FrameworkOutput } from '../../../src/main/learning/framework'
import { listMetas, RAW_CACHE_DIR, readMeta } from '../../../src/main/ingest/cache'
import { IngestPipeline, splitVisionReply, uniqueRawName, type PipelineDeps } from '../../../src/main/ingest/pipeline'
import { readSourcePassage } from '../../../src/main/ingest/citations'
import { makeDocx } from '../../fixtures/make-docx'
import { makePptx } from '../../fixtures/make-pptx'
import { makeXlsx } from '../../fixtures/make-xlsx'
import { fakeSoffice } from '../../fixtures/fake-soffice'
import { makePdf, textPage } from '../../fixtures/make-pdf'
import { fakeRouter, tempDir, writeFiles, type Script } from '../helpers'

async function eventuallyState(p: IngestPipeline, state: string): Promise<void> {
  const start = Date.now()
  while (!p.list().some((s) => s.state === state)) {
    if (Date.now() - start > 8000) throw new Error(`never reached ${state}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('ingest pipeline', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let statuses: IngestStatus[][]
  let kickoffs: { meta: RawCacheMeta; text: string; output?: FrameworkOutput }[]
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

  function pipeline(scripts: Parameters<typeof fakeRouter>[0] = {}, extra: Partial<PipelineDeps> = {}) {
    const { router, calls } = fakeRouter(scripts)
    const p = new IngestPipeline({
      root: dir,
      writer: new Writer(dir, new InternalWrites()),
      router: () => router,
      kickoff: async (meta, text, output) => {
        if (kickoffError) throw kickoffError
        kickoffs.push({ meta, text, output })
      },
      onStatus: (s) => statuses.push(s),
      onIndexed: () => indexed++,
      now: () => new Date('2026-12-12T08:00:00Z'),
      // Tests never start a real LibreOffice unless they pass a fake one.
      office: { soffice: null },
      ...extra
    })
    return { p, calls }
  }

  const summaries: Script = (req) => {
    const ids = [...String(req.messages[0]!.content).matchAll(/\[(s\d+)\]/g)].map((m) => m[1])
    return JSON.stringify({ summaries: ids.map((id) => ({ id, summary: `Summary of ${id}` })) })
  }

  const shortDoc: Script = (req) => {
    const ids = [...String(req.messages[0]!.content).matchAll(/\[(s\d+)\]/g)].map((m) => m[1])
    return JSON.stringify({
      summaries: ids.map((id) => ({ id, summary: `Summary of ${id}` })),
      concepts: [{ title: 'KiH', parent: null, summary: 'Knobs into holes.', question: 'Why KiH?' }]
    })
  }

  it('[R-ING-25] cancelling a queued file removes it; cancelling the running one stops it, writes no cache, is not a failure, and the next file goes on', async () => {
    await writeFiles(dir, { 'raw/a.md': '# A\nalpha\n', 'raw/b.md': '# B\nbeta\n', 'raw/c.md': '# C\ngamma\n' })
    let first = true
    const { p, calls } = pipeline({
      raw_router: (req) => (first ? ((first = false), new Promise<string>(() => {})) : summaries(req))
    })
    p.enqueue('raw/a.md')
    p.enqueue('raw/b.md')
    p.enqueue('raw/c.md')
    await new Promise((r) => setTimeout(r, 50))
    expect(p.list().find((s) => s.file === 'raw/a.md')?.state).toBe('summarizing')
    p.cancel('raw/b.md')
    expect(p.list().map((s) => s.file)).not.toContain('raw/b.md')
    p.cancel('raw/a.md')
    await p.whenIdle()
    expect(p.list()).toEqual([])
    expect((await listMetas(dir)).map((m) => m.source)).toEqual(['raw/c.md'])
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(2)
    expect(kickoffs.map((k) => k.meta.source)).toEqual(['raw/c.md'])
    p.cancel('raw/never-queued.md')
  })

  it('[R-ING-25] asking again for a file that is waiting adds nothing; asking while it is stopping starts it again once, after it has stopped', async () => {
    await writeFiles(dir, { 'raw/a.md': '# A\nalpha\n', 'raw/b.md': '# B\nbeta\n' })
    let hang = true
    const { p, calls } = pipeline({ raw_router: (req) => (hang ? ((hang = false), new Promise<string>(() => {})) : summaries(req)) })
    p.enqueue('raw/a.md')
    p.enqueue('raw/b.md')
    p.enqueue('raw/b.md', { reingest: true })
    p.enqueue('raw/b.md', { reingest: true })
    await new Promise((r) => setTimeout(r, 50))
    p.cancel('raw/a.md')
    expect(p.list().find((s) => s.file === 'raw/a.md')?.state).toBe('canceling')
    p.cancel('raw/a.md')
    p.enqueue('raw/a.md')
    p.enqueue('raw/a.md', { reingest: true })
    expect(p.list().find((s) => s.file === 'raw/a.md')?.state).toBe('canceling')
    await p.whenIdle()
    expect(p.list()).toEqual([])
    expect((await listMetas(dir)).map((m) => m.source).sort()).toEqual(['raw/a.md', 'raw/b.md'])
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(3)
  })

  it('[R-ING-25] cancelling while LibreOffice is rendering stops it at once and does not degrade the file to “not rendered”', async () => {
    const slides = await makePptx([{ objects: [{ type: 'title', text: 'Flow' }, { type: 'smartart' }] }])
    await writeFiles(dir, { 'raw/deck.pptx': slides })
    const hung = await fakeSoffice({ hang: true })
    const { p } = pipeline({ raw_router: summaries }, { office: { soffice: hung.path, timeoutMs: 20_000 } })
    p.enqueue('raw/deck.pptx')
    await eventuallyState(p, 'rendering')
    const started = Date.now()
    p.cancel('raw/deck.pptx')
    await p.whenIdle()
    expect(Date.now() - started).toBeLessThan(5000)
    expect(p.list()).toEqual([])
    expect(await listMetas(dir)).toEqual([])
  })

  it('[R-ING-11] disposing drops everything still queued and refuses new files', async () => {
    await writeFiles(dir, { 'raw/a.md': '# A\nalpha\n', 'raw/b.md': '# B\nbeta\n' })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { p, calls } = pipeline({
      raw_router: async (req) => {
        await gate
        return summaries(req)
      }
    })
    p.enqueue('raw/a.md')
    p.enqueue('raw/b.md')
    await new Promise((r) => setTimeout(r, 30))
    p.dispose()
    expect(p.list().map((s) => s.file)).toEqual(['raw/a.md'])
    p.enqueue('raw/c.md')
    release()
    await p.whenIdle()
    expect(p.list().map((s) => s.file)).not.toContain('raw/b.md')
    expect(p.list().map((s) => s.file)).not.toContain('raw/c.md')
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(1)
  })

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
      parser_version: 2,
      page_routes: [],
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

  it('[R-KICK-05] the quiet search for a short document gets the cancellation signal of its own ingest', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# KiH\nheavy chains\n## Light chains\nmispairing\n' })
    const seen: (AbortSignal | undefined)[] = []
    const { p } = pipeline({ wiki_compiler: shortDoc }, { notes: async (_meta, signal) => (seen.push(signal), '') })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBeInstanceOf(AbortSignal)
  })

  it('[R-ING-07] a PDF without pages is reported as unreadable, not cached as an empty document', async () => {
    await writeFiles(dir, { 'raw/.keep': '' })
    await writeFile(join(dir, 'raw/empty.pdf'), makePdf([]))
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/empty.pdf')
    await p.whenIdle()
    expect(statuses.at(-1)![0]).toMatchObject({ file: 'raw/empty.pdf', state: 'failed', problem: { kind: 'unreadable' } })
    expect(await listMetas(dir)).toEqual([])
  })

  it('[R-KICK-05] a short document is summarized and kicked off in a single call', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# KiH\nheavy chains\n## Light chains\nmispairing\n' })
    const { p, calls } = pipeline({ wiki_compiler: shortDoc })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    expect(calls.map((c) => c.taskType)).toEqual(['wiki_compiler'])
    expect(String(calls[0]!.messages[0]!.content)).toContain('Text:\n# KiH\nheavy chains')
    const [meta] = await listMetas(dir)
    expect(meta!.sections.map((s) => s.summary)).toEqual(['Summary of s1', 'Summary of s2'])
    expect(kickoffs).toEqual([
      expect.objectContaining({
        output: { concepts: [{ title: 'KiH', parent: null, summary: 'Knobs into holes.', question: 'Why KiH?' }] }
      })
    ])
    expect(statuses.map((s) => s[0]?.state ?? 'done')).toEqual(['queued', 'parsing', 'summarizing', 'kickoff', 'done'])
  })

  it('[R-KICK-05] a long document keeps the summary call and the kickoff call separate', async () => {
    await writeFiles(dir, { 'raw/long.md': `# One\n${'word '.repeat(3000)}\nTAIL` })
    const { p, calls } = pipeline({ raw_router: summaries, wiki_compiler: () => JSON.stringify({ concepts: [] }) })
    p.enqueue('raw/long.md')
    await p.whenIdle()
    expect(calls.map((c) => c.taskType)).toEqual(['raw_router'])
    expect(kickoffs).toHaveLength(1)
    expect(kickoffs[0]!.output).toBeUndefined()
    expect(kickoffs[0]!.text.endsWith('TAIL')).toBe(true)
  })

  it('[R-KICK-05] a failed combined call falls back to the two separate calls', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# KiH\nheavy chains\n' })
    let attempts = 0
    const { p, calls } = pipeline({
      raw_router: summaries,
      wiki_compiler: () => (++attempts <= 2 ? 'not json' : JSON.stringify({ concepts: [] }))
    })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    expect(calls.map((c) => c.taskType)).toEqual(['wiki_compiler', 'wiki_compiler', 'raw_router'])
    expect((await listMetas(dir))[0]).toMatchObject({ kickoff_done: true, sections: [{ summary: 'Summary of s1' }] })
    expect(kickoffs[0]!.output).toBeUndefined()
  })

  it('[R-KICK-05] reingesting a document whose kickoff is done only summarizes', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# KiH\nheavy chains\n' })
    const { p, calls } = pipeline({ raw_router: summaries, wiki_compiler: shortDoc })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    expect(calls.map((c) => c.taskType)).toEqual(['wiki_compiler'])
    calls.length = 0
    p.enqueue('raw/notes.md', { reingest: true })
    await p.whenIdle()
    expect(calls.map((c) => c.taskType)).toEqual(['raw_router'])
    expect(kickoffs).toHaveLength(1)
  })

  it('[R-ING-13] old cache metadata gets safe defaults and is not rewritten on read', async () => {
    await writeFiles(dir, {
      '.workbench/raw_cache/old/meta.json': JSON.stringify({
        id: 'old',
        source: 'raw/old.md',
        aliases: [],
        sha256: 'x',
        kind: 'text',
        mode: 'plain',
        title: 'old',
        sections: [],
        kickoff_done: false,
        created_at: ''
      })
    })
    expect(await readMeta(dir, 'old')).toMatchObject({ parser_version: 1, page_routes: [], chunks: [] })
  })

  it('[R-ING-13] explicit reingest rebuilds chunks and keeps aliases and a completed kickoff', async () => {
    await writeFiles(dir, { 'raw/notes.md': '# One\nalpha\n\nbeta\n' })
    const { p, calls } = pipeline({ raw_router: summaries })
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    const [first] = await listMetas(dir)
    await writeFile(
      join(dir, RAW_CACHE_DIR, first!.id, 'meta.json'),
      JSON.stringify({ ...first, aliases: ['raw/alias.md'], parser_version: 1, chunks: [], kickoff_done: true })
    )
    const before = calls.length
    p.enqueue('raw/notes.md')
    await p.whenIdle()
    expect((await listMetas(dir))[0]!.parser_version).toBe(1)
    expect(calls.length).toBe(before)
    p.enqueue('raw/notes.md', { reingest: true })
    await p.whenIdle()
    const [rebuilt] = await listMetas(dir)
    expect(rebuilt).toMatchObject({ parser_version: 2, aliases: ['raw/alias.md'], kickoff_done: true })
    expect(rebuilt!.chunks.length).toBeGreaterThan(0)
    expect(kickoffs).toHaveLength(1)
  })

  it('[R-ING-15] a DOCX is indexed by section, cited without a page and flagged as page-less', async () => {
    const docx = await makeDocx(
      [
        { style: 'Heading1', text: 'Assembly' },
        { text: 'Intro.' },
        { style: 'Heading2', text: 'Heavy chains' },
        { text: 'A protrusion fits the cavity.' }
      ],
      [['Variant', 'KD'], ['KiH', '12.5']]
    )
    await writeFiles(dir, { 'raw/a.docx': docx })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/a.docx')
    await p.whenIdle()
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ kind: 'docx', mode: 'docx', title: 'Assembly' })
    expect(meta!.sections.map((s) => s.title)).toEqual(['Assembly', 'Heavy chains'])
    const chunk = meta!.chunks.find((c) => c.id === 's2_chunk2')!
    expect(chunk.page).toBeNull()
    const passage = await readSourcePassage(dir, 'raw/a.docx', chunk.id)
    expect(passage).toMatchObject({ status: 'valid', page: null, sectionTitle: 'Heavy chains', extraction: 'docx', risk: ['no_pages', 'images_skipped'] })
    expect(passage.text).toContain('A protrusion fits the cavity.')
  })

  it('[R-ING-16] a corrupt DOCX fails with a readable reason and writes no cache', async () => {
    await writeFiles(dir, { 'raw/bad.docx': 'not a zip' })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/bad.docx')
    await p.whenIdle()
    expect(await listMetas(dir)).toEqual([])
    expect(kickoffs).toHaveLength(0)
    expect(statuses.at(-1)?.[0]).toMatchObject({ state: 'failed' })
  })

  it('[R-ING-18] an XLSX is indexed by sheet, cited by range and flags cached formulas', async () => {
    const xlsx = await makeXlsx([
      { name: 'Sheet1', cells: { A1: { v: 'Variant' }, B1: { v: 'KD' }, A2: { v: 'KiH' }, B2: { v: 0.125, s: 1 }, A3: { v: 'calc' }, B3: { f: 'B2*2', v: 0.25 } } }
    ])
    await writeFiles(dir, { 'raw/kd.xlsx': xlsx })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/kd.xlsx')
    await p.whenIdle()
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ kind: 'xlsx', mode: 'xlsx', title: 'kd.xlsx' })
    expect(meta!.chunks.map((c) => c.id)).toEqual(['sheet1_A1-B3'])
    const passage = await readSourcePassage(dir, 'raw/kd.xlsx', 'sheet1_A1-B3')
    expect(passage).toMatchObject({ status: 'valid', page: null, range: 'A1:B3', extraction: 'xlsx', risk: ['formula_cache', 'charts_skipped'] })
    expect(passage.text).toContain('| 2 | KiH | 12.5% (raw 0.125) |')
  })

  it('[R-ING-16] a corrupt XLSX fails with a readable reason and writes no cache', async () => {
    await writeFiles(dir, { 'raw/bad.xlsx': 'not a zip' })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/bad.xlsx')
    await p.whenIdle()
    expect(await listMetas(dir)).toEqual([])
    expect(statuses.at(-1)?.[0]).toMatchObject({ state: 'failed' })
  })

  it('[R-ING-20] a PPTX is indexed by slide, cited by slide number and keeps per-slide risks', async () => {
    const pptx = await makePptx([
      { objects: [{ type: 'title', text: 'Plan' }, { type: 'text', text: 'Pilot then launch.' }] },
      { objects: [{ type: 'title', text: 'Flow' }, { type: 'smartart' }, { type: 'connector' }] }
    ])
    await writeFiles(dir, { 'raw/deck.pptx': pptx })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/deck.pptx')
    await p.whenIdle()
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ kind: 'pptx', mode: 'pptx', title: 'deck.pptx' })
    expect(meta!.sections.map((s) => s.title)).toEqual(['Slide 1 · Plan', 'Slide 2 · Flow'])
    const ok = await readSourcePassage(dir, 'raw/deck.pptx', 'slide1_chunk2')
    expect(ok).toMatchObject({ status: 'valid', page: 1, extraction: 'pptx', risk: [], text: 'Text: Pilot then launch.' })
    const risky = await readSourcePassage(dir, 'raw/deck.pptx', 'slide2_chunk1')
    expect(risky).toMatchObject({ page: 2, risk: ['smartart', 'connectors', 'no_render'] })
  })

  it('[R-ING-16] a corrupt PPTX fails with a readable reason and writes no cache', async () => {
    await writeFiles(dir, { 'raw/bad.pptx': 'not a zip' })
    const { p } = pipeline({ raw_router: summaries })
    p.enqueue('raw/bad.pptx')
    await p.whenIdle()
    expect(await listMetas(dir)).toEqual([])
    expect(statuses.at(-1)?.[0]).toMatchObject({ state: 'failed' })
  })

  it('[R-ING-10] imported Office files (drop, picker) are copied into raw/ and indexed by their own parser', async () => {
    const outside = join(dir, '..', `outside-${Date.now()}`)
    await writeFiles(outside, {
      'a.docx': await makeDocx([{ style: 'Heading1', text: 'D' }, { text: 'body' }]),
      'b.xlsx': await makeXlsx([{ name: 'S', cells: { A1: { v: 'x' } } }]),
      'c.pptx': await makePptx([{ objects: [{ type: 'text', text: 'x' }] }])
    })
    const { p } = pipeline({ raw_router: summaries })
    const { added } = await p.importFiles(['a.docx', 'b.xlsx', 'c.pptx'].map((f) => join(outside, f)))
    await p.whenIdle()
    expect(added).toEqual(['raw/a.docx', 'raw/b.xlsx', 'raw/c.pptx'])
    expect((await listMetas(dir)).map((m) => m.kind).sort()).toEqual(['docx', 'pptx', 'xlsx'])
    expect(statuses.at(-1)).toEqual([])
  })

  describe('PPTX visual rendering (R-ING-21)', () => {
    const slides = () =>
      makePptx([
        { objects: [{ type: 'title', text: 'Flow' }, { type: 'smartart' }] },
        { objects: [{ type: 'title', text: 'Hidden' }, { type: 'picture' }], hidden: true },
        { objects: [{ type: 'title', text: 'Plain' }] },
        { objects: [{ type: 'title', text: 'Photo' }, { type: 'picture' }] }
      ])
    const visionOf = (seen: number[][]): Script => (req) => {
      const content = req.messages[0]!.content as { type: string; text?: string }[]
      const pages = [...String(content[0]!.text).matchAll(/\d+/g)].map((m) => Number(m[0]))
      seen.push(pages)
      return pages.map((n) => `<!-- page ${n} -->\nDiagram on pdf page ${n}`).join('\n')
    }
    async function pdfFile(pages: number) {
      const path = join(dir, `render-${pages}.pdf`)
      await writeFile(path, makePdf(Array.from({ length: pages }, (_, i) => textPage(`Page ${i + 1}`))))
      return path
    }
    async function ingest(extra: Partial<PipelineDeps>, scripts: Parameters<typeof fakeRouter>[0] = {}) {
      await writeFiles(dir, { 'raw/deck.pptx': await slides() })
      const out = pipeline({ raw_router: summaries, ...scripts }, extra)
      out.p.enqueue('raw/deck.pptx')
      await out.p.whenIdle()
      return { ...out, meta: (await listMetas(dir))[0]! }
    }

    it('[R-ING-21] renders only visible risky slides, maps PDF pages to slides and merges the transcript', async () => {
      const fake = await fakeSoffice({ copy: await pdfFile(3) })
      const seen: number[][] = []
      const { meta, calls } = await ingest({ office: { soffice: fake.path } }, { pdf_vision: visionOf(seen) })
      expect(seen).toEqual([[1, 3]])
      expect(calls.filter((c) => c.taskType === 'pdf_vision')).toHaveLength(1)
      expect(meta.render_problem).toBeNull()
      expect(meta.vision_pages).toEqual([1, 4])
      const text = await readFile(join(dir, RAW_CACHE_DIR, meta.id, 'text.md'), 'utf-8')
      expect(text).toContain('Visual: Diagram on pdf page 1')
      expect(text).toContain('Visual: Diagram on pdf page 3')
      expect(meta.chunks.map((c) => c.id)).toContain('slide4_chunk2')
      expect(meta.page_routes).toEqual([
        { page: 1, route: 'vision', reasons: ['smartart'] },
        { page: 2, route: 'text', reasons: ['pictures'] },
        { page: 4, route: 'vision', reasons: ['pictures'] }
      ])
      expect(statuses.flat().map((s) => s.state)).toContain('rendering')
      expect(await listMetas(dir)).toHaveLength(1)
      expect((await readdir(join(dir, RAW_CACHE_DIR))).sort()).toEqual([meta.id])
    })

    it('[R-ING-21] without LibreOffice the native text is kept and the affected slides are listed', async () => {
      const { meta, calls } = await ingest({ office: { soffice: null } }, { pdf_vision: () => 'unused' })
      expect(calls.filter((c) => c.taskType === 'pdf_vision')).toHaveLength(0)
      expect(meta.render_problem).toMatchObject({ cause: 'unavailable', pages: [1, 4] })
      expect(meta.page_routes).toEqual([
        { page: 1, route: 'text', reasons: ['smartart', 'no_render'] },
        { page: 2, route: 'text', reasons: ['pictures'] },
        { page: 4, route: 'text', reasons: ['pictures', 'no_render'] }
      ])
      expect(meta.sections.map((s) => s.title)).toEqual(['Slide 1 · Flow', 'Slide 2 · Hidden (hidden)', 'Slide 3 · Plain', 'Slide 4 · Photo'])
      expect(kickoffs).toHaveLength(1)
    })

    it('[R-ING-21] a PDF whose page count does not match the visible slides is not trusted', async () => {
      const fake = await fakeSoffice({ copy: await pdfFile(2) })
      const { meta, calls } = await ingest({ office: { soffice: fake.path } }, { pdf_vision: () => 'unused' })
      expect(calls.filter((c) => c.taskType === 'pdf_vision')).toHaveLength(0)
      expect(meta.render_problem).toMatchObject({ cause: 'mapping', pages: [1, 4], pdf_pages: 2, slides: 3 })
    })

    it('[R-ING-21] a crash, a timeout and a failed transcription all degrade without failing the ingest', async () => {
      const crash = await fakeSoffice({ exit: 1 })
      expect((await ingest({ office: { soffice: crash.path } })).meta.render_problem).toMatchObject({ cause: 'failed', pages: [1, 4] })
      await rm(join(dir, 'raw'), { recursive: true })
      await rm(join(dir, RAW_CACHE_DIR), { recursive: true })
      const hung = await fakeSoffice({ hang: true })
      expect((await ingest({ office: { soffice: hung.path, timeoutMs: 300 } })).meta.render_problem).toMatchObject({ cause: 'timeout' })
    })

    it('[R-ING-21] a failed transcription is the model task failing, not LibreOffice: the ingest fails with that problem instead of passing as a rendering degrade', async () => {
      const ok = await fakeSoffice({ copy: await pdfFile(3) })
      await writeFiles(dir, { 'raw/deck.pptx': await slides() })
      const { p } = pipeline({ raw_router: summaries, pdf_vision: () => { throw new Error('vision down') } }, { office: { soffice: ok.path } })
      p.enqueue('raw/deck.pptx')
      await p.whenIdle()
      expect(p.list()[0]).toMatchObject({ file: 'raw/deck.pptx', state: 'failed', problem: { kind: 'unreadable', message: 'vision down' } })
    })

    it('[R-ING-21] a deck without visual risk never starts LibreOffice', async () => {
      const fake = await fakeSoffice({ exit: 1 })
      await writeFiles(dir, { 'raw/plain.pptx': await makePptx([{ objects: [{ type: 'title', text: 'Only text' }] }]) })
      const { p } = pipeline({ raw_router: summaries }, { office: { soffice: fake.path } })
      p.enqueue('raw/plain.pptx')
      await p.whenIdle()
      expect((await listMetas(dir))[0]!.render_problem).toBeNull()
      await expect(readFile(fake.log)).rejects.toThrow()
    })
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
    const pdf = makePdf([
      textPage('Introduction', 18),
      textPage('Scan 2', 1),
      textPage('Scan 3', 1),
      textPage('Scan 4', 1),
      textPage('Scan 5', 1),
      textPage('Scan 6', 1),
      textPage('Methods', 18),
      textPage('Results', 18),
      textPage('Discussion', 18),
      textPage('Refs', 18)
    ])
    const cacheId = sha256(Buffer.from(pdf)).slice(0, 16)
    await writeFiles(dir, { 'raw/.keep': '', [`${RAW_CACHE_DIR}/${cacheId}/pages/p-2.png`]: 'obsolete render' })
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
    const pagesDir = join(dir, RAW_CACHE_DIR, cacheId, 'pages-v2')
    expect((await readdir(pagesDir)).sort()).toEqual(['p-2.png', 'p-3.png', 'p-4.png', 'p-5.png'])
    const firstRender = (await stat(join(pagesDir, 'p-2.png'))).mtimeMs

    // Five low-text pages go to vision independently (R-ING-06), in batches of 4 + 1.
    fail = false
    calls.length = 0
    p.enqueue('raw/scan.pdf')
    await p.whenIdle()
    const visionCalls = calls.filter((c) => c.taskType === 'pdf_vision')
    expect(visionCalls.map((c) => (c.messages[0]!.content as unknown[]).length - 1)).toEqual([4, 1])
    expect((await stat(join(pagesDir, 'p-2.png'))).mtimeMs).toBe(firstRender)
    expect((await readdir(pagesDir)).sort()).toEqual(['p-2.png', 'p-3.png', 'p-4.png', 'p-5.png', 'p-6.png'])
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ mode: 'mixed', pages: 10, vision_pages: [2, 3, 4, 5, 6] })
    expect(meta!.page_routes.map((r) => r.route)).toEqual(['text', 'vision', 'vision', 'vision', 'vision', 'vision', 'text', 'text', 'text', 'text'])
    expect(meta!.page_routes[1]).toMatchObject({ page: 2, route: 'vision', reasons: ['missing_text'] })
    expect(meta!.sections.map((s) => s.title).slice(0, 3)).toEqual(['Introduction', 'Figure page 2', 'Figure page 3'])
    expect(statuses.flat().some((s) => s.state === 'vision' && s.progress?.done === 4 && s.progress.total === 5)).toBe(true)
  })

  it('[R-ING-07] handles spaces in names, non-contiguous risky pages and a short final batch', async () => {
    const pages = Array.from({ length: 11 }, (_, i) => (i % 2 === 0 ? textPage(`Scan ${i + 1}`, 1) : textPage(`Body ${i + 1}`, 18)))
    await writeFiles(dir, {})
    await import('node:fs/promises').then((fs) => fs.mkdir(join(dir, 'raw'), { recursive: true }))
    await writeFile(join(dir, 'raw/my scan.pdf'), makePdf(['raster', 'blank', ...pages.slice(2)]))
    const seen: number[][] = []
    const vision: Script = (req) => {
      const batch = String((req.messages[0]!.content as { type: string; text?: string }[])[0]!.text).match(/\d+/g)!.map(Number)
      seen.push(batch)
      return batch.map((n) => `<!-- page ${n} -->\n# Figure page ${n}\ntranscribed ${n}`).join('\n')
    }
    const { p } = pipeline({ pdf_vision: vision, raw_router: summaries })
    p.enqueue('raw/my scan.pdf')
    await p.whenIdle()
    expect(seen).toEqual([[1, 3, 5, 7], [9, 11]])
    const [meta] = await listMetas(dir)
    expect(meta).toMatchObject({ source: 'raw/my scan.pdf', vision_pages: [1, 3, 5, 7, 9, 11] })
    expect(meta!.page_routes[0]).toMatchObject({ page: 1, route: 'vision', reasons: ['missing_text', 'images'] })
    expect(meta!.page_routes[1]).toMatchObject({ page: 2, route: 'skip' })
    expect(meta!.chunks.some((c) => c.page === 2)).toBe(false)
    expect(meta!.chunks.find((c) => c.page === 9)).toMatchObject({ id: 'p9_chunk1' })
  })

  it('[R-ING-07] a failed reingest keeps the previous cache readable', async () => {
    const pdf = makePdf([textPage('Body', 18), textPage('Scan', 1)])
    await writeFiles(dir, {})
    await import('node:fs/promises').then((fs) => fs.mkdir(join(dir, 'raw'), { recursive: true }))
    await writeFile(join(dir, 'raw/scan.pdf'), pdf)
    let fail = false
    const vision: Script = (req) => {
      if (fail) throw new Error('vision down')
      const batch = String((req.messages[0]!.content as { type: string; text?: string }[])[0]!.text).match(/\d+/g)!.map(Number)
      return batch.map((n) => `<!-- page ${n} -->\n# Figure page ${n}\ntranscribed ${n}`).join('\n')
    }
    const { p } = pipeline({ pdf_vision: vision, raw_router: summaries })
    p.enqueue('raw/scan.pdf')
    await p.whenIdle()
    const [before] = await listMetas(dir)
    fail = true
    p.enqueue('raw/scan.pdf', { reingest: true })
    await p.whenIdle()
    expect(p.list()[0]).toMatchObject({ state: 'failed', problem: { kind: 'unreadable', message: 'vision down' } })
    const [after] = await listMetas(dir)
    expect(after).toEqual(before)
  })

  it('[R-ING-07] a vision reply must match requested pages one-to-one and in order', () => {
    expect(splitVisionReply('<!-- page 5 -->a\n<!-- page 6 -->b', [5, 6])).toEqual(new Map([[5, 'a'], [6, 'b']]))
    expect(() => splitVisionReply('just text', [5, 6])).toThrow('Vision reply has no page markers')
    expect(() => splitVisionReply('prefix <!-- page 5 -->a', [5])).toThrow('Vision reply has text before the first page marker')
    expect(() => splitVisionReply('<!-- page 6 -->b\n<!-- page 5 -->a', [5, 6])).toThrow('Vision reply page 6 arrived where page 5 was requested')
    expect(() => splitVisionReply('<!-- page 5 -->a', [5, 6])).toThrow('Vision reply has 1 page sections for 2 requested pages')
    expect(() => splitVisionReply('<!-- page 5 -->a\n<!-- page 5 -->b', [5, 6])).toThrow('Vision reply page 5 arrived where page 6 was requested')
    expect(() => splitVisionReply('<!-- page 5 --> \n<!-- page 6 -->b', [5, 6])).toThrow('Vision reply for page 5 is empty')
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
    const { added } = await p.importFiles([join(dir, 'outside/paper.md'), join(dir, 'outside/other.md')])
    expect(added).toEqual(['raw/paper (2).md', 'raw/other.md'])
    await p.whenIdle()
    expect(order).toEqual(['Document: paper (2).md', 'Document: other.md'])
    expect(await readFile(join(dir, 'raw/paper (2).md'), 'utf-8')).toBe('# A\nx')
  })

  it('[R-ING-10] one file that cannot be imported does not stop the ones after it, and is reported with why', async () => {
    await writeFiles(dir, { 'outside/ok.md': '# ok\nx' })
    const { p } = pipeline({ raw_router: summaries })
    const result = await p.importFiles([join(dir, 'outside/missing.md'), join(dir, 'outside/ok.md')])
    expect(result.added).toEqual(['raw/ok.md'])
    expect(result.failed).toEqual([{ path: join(dir, 'outside/missing.md'), reason: expect.stringContaining('ENOENT') }])
    await p.whenIdle()
  })
})

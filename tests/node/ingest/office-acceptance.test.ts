// @vitest-environment node
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { listMetas, RAW_CACHE_DIR } from '../../../src/main/ingest/cache'
import { chunkAnchor } from '../../../src/main/ingest/chunks'
import { readSourcePassage, resolveCitations } from '../../../src/main/ingest/citations'
import { IngestPipeline } from '../../../src/main/ingest/pipeline'
import type { RawCacheMeta } from '../../../src/shared/schema'
import type { IngestStatus } from '../../../src/shared/workspace'
import { makeDocx } from '../../fixtures/make-docx'
import { makePptx } from '../../fixtures/make-pptx'
import { makeXlsx } from '../../fixtures/make-xlsx'
import { fakeRouter, tempDir, writeFiles } from '../helpers'

/**
 * R-ING-22: one study written three ways. Every number below is the known answer;
 * the three files share the stem `study` so cross-format name clashes are exercised too.
 */
const TITLE = 'Bispecific assembly study'
const docx = () =>
  makeDocx(
    [
      { style: 'Heading1', text: TITLE },
      { text: 'Two heavy chains must pair.' },
      { style: 'Heading2', text: 'Heavy chains' },
      { text: 'A protrusion fits the cavity.', footnote: 'Ridgway et al., 1996.' },
      { style: 'Heading4', text: 'Assay detail' },
      { text: 'Measured by SPR at 25 C.' }
    ],
    [['Variant', 'KD (nM)'], ['KiH', '12.5'], ['CrossMab', '3.0']]
  )
const xlsx = () =>
  makeXlsx([
    {
      name: 'Binding',
      cells: {
        A1: { v: 'Variant' }, B1: { v: 'KD (nM)' }, C1: { v: 'Fraction' },
        A2: { v: 'KiH' }, B2: { v: 12.5 }, C2: { v: 0.125, s: 1 },
        A3: { v: 'CrossMab' }, B3: { v: 3 }, C3: { f: 'B3/B2', v: 0.24, s: 1 },
        A4: { v: 'Blank' }, B4: { v: 0 }
      }
    },
    { name: 'Notes', cells: { A1: { v: 'Measured by SPR at 25 C.' } } }
  ])
const pptx = () =>
  makePptx([
    {
      objects: [
        { type: 'title', text: TITLE },
        { type: 'text', text: 'A protrusion fits the cavity.' },
        { type: 'table', rows: [['Variant', 'KD (nM)'], ['KiH', '12.5'], ['CrossMab', '3.0']] },
        { type: 'chart', title: 'KD', categories: ['KiH', 'CrossMab'], series: [{ name: 'KD (nM)', values: [12.5, 3] }] }
      ],
      notes: 'Measured by SPR at 25 C.'
    },
    { objects: [{ type: 'title', text: 'Assembly flow' }, { type: 'smartart' }] }
  ])

describe('Office known-answer acceptance', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let statuses: IngestStatus[][]

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    statuses = []
  })
  afterEach(() => cleanup())

  function pipeline() {
    const { router } = fakeRouter({ raw_router: (req) => JSON.stringify({ summaries: [...String(req.messages[0]!.content).matchAll(/^\[(s\d+)\]/gm)].map((m) => ({ id: m[1], summary: `Summary ${m[1]}` })) }) })
    return new IngestPipeline({
      root: dir,
      writer: new Writer(dir, new InternalWrites()),
      router: () => router,
      kickoff: async () => {},
      onStatus: (s) => statuses.push(s),
      onIndexed: () => {},
      now: () => new Date('2026-12-13T08:00:00Z'),
      office: { soffice: null }
    })
  }
  async function ingestAll() {
    await writeFiles(dir, { 'raw/study.docx': await docx(), 'raw/study.xlsx': await xlsx(), 'raw/study.pptx': await pptx() })
    const p = pipeline()
    for (const f of ['raw/study.docx', 'raw/study.xlsx', 'raw/study.pptx']) p.enqueue(f)
    await p.whenIdle()
    const metas = await listMetas(dir)
    const by = (kind: string) => metas.find((m) => m.kind === kind)!
    return { p, metas, docx: by('docx'), xlsx: by('xlsx'), pptx: by('pptx') }
  }
  const textOf = (m: RawCacheMeta) => readFile(join(dir, RAW_CACHE_DIR, m.id, 'text.md'), 'utf-8')

  it('[R-ING-22] each format yields the expected sections and table values', async () => {
    const { docx: d, xlsx: x, pptx: p } = await ingestAll()
    expect(d.sections.map((s) => s.title)).toEqual([TITLE, 'Heavy chains', 'Assay detail'])
    expect(x.sections.map((s) => s.title)).toEqual(['Binding', 'Notes'])
    expect(p.sections.map((s) => s.title)).toEqual([`Slide 1 · ${TITLE}`, 'Slide 2 · Assembly flow'])

    const dt = await textOf(d)
    const xt = await textOf(x)
    const pt = await textOf(p)
    expect(dt).toContain('| KiH | 12.5 |')
    expect(dt).toContain('| CrossMab | 3.0 |')
    expect(dt).toContain('Ridgway et al., 1996.')
    expect(xt).toContain('| 2 | KiH | 12.5 | 12.5% (raw 0.125) |')
    expect(xt).toContain('| 3 | CrossMab | 3 | 24.0% (raw 0.24) {=B3/B2} |')
    expect(xt).toContain('| 4 | Blank | 0 |  |')
    expect(pt).toContain('| KiH | 12.5 |')
    expect(pt).toContain('| CrossMab | 3.0 |')
    expect(pt).toContain('| KiH | 12.5 |\n| CrossMab | 3 |')
    expect(pt).toContain('Notes: Measured by SPR at 25 C.')
    for (const text of [dt, pt]) expect(text).toContain('A protrusion fits the cavity.')
    for (const text of [dt, xt, pt]) expect(text).toContain('Measured by SPR at 25 C.')
  })

  it('[R-ING-22] every chunk resolves as a valid citation to its own file, even with the same stem', async () => {
    const all = await ingestAll()
    const { metas } = all
    expect(metas.map((m) => m.source).sort()).toEqual(['raw/study.docx', 'raw/study.pptx', 'raw/study.xlsx'])
    expect(new Set(metas.map((m) => m.id)).size).toBe(3)
    for (const meta of metas) {
      const text = await textOf(meta)
      expect(meta.chunks.length).toBeGreaterThan(0)
      const answer = meta.chunks.map((c) => chunkAnchor(meta.source, c)).join(' ')
      const resolved = await resolveCitations(dir, answer)
      expect(resolved).toHaveLength(meta.chunks.length)
      expect(resolved.every((c) => c.status === 'valid' && c.source === meta.source)).toBe(true)
      for (const chunk of meta.chunks) {
        expect(chunk.end).toBeGreaterThan(chunk.start)
        const passage = await readSourcePassage(dir, meta.source, chunk.id)
        expect(passage.text).toBe(text.slice(chunk.start, chunk.end))
        expect(passage.status).toBe('valid')
      }
    }
    const { docx: d, xlsx: x, pptx: p } = all
    expect(d.chunks.every((c) => c.page === null)).toBe(true)
    expect(x.chunks.every((c) => c.page === null && /^[a-z0-9-]+_A\d+-[A-Z]+\d+$/.test(c.id))).toBe(true)
    expect(p.chunks.map((c) => c.page)).toEqual([1, 1, 1, 1, 1, 2])
  })

  it('[R-ING-22] the cache holds only meta and text, raw files stay byte-identical and no temp files remain', async () => {
    const before = { d: await docx(), x: await xlsx(), p: await pptx() }
    const { metas } = await ingestAll()
    for (const meta of metas) expect((await readdir(join(dir, RAW_CACHE_DIR, meta.id))).sort()).toEqual(['meta.json', 'text.md'])
    expect(await readFile(join(dir, 'raw/study.docx'))).toEqual(before.d)
    expect(await readFile(join(dir, 'raw/study.xlsx'))).toEqual(before.x)
    expect(await readFile(join(dir, 'raw/study.pptx'))).toEqual(before.p)
    expect((await readdir(join(dir, 'raw'))).sort()).toEqual(['study.docx', 'study.pptx', 'study.xlsx'])
    const stray = (await readdir(dir, { recursive: true })).filter((f) => /\.(part|tmp)$|download-|sinter-soffice/.test(String(f)))
    expect(stray).toEqual([])
  })

  it('[R-ING-22] the slide that only holds a diagram is reported as unread, with the native text kept', async () => {
    const { pptx: p } = await ingestAll()
    expect(p.render_problem).toMatchObject({ cause: 'unavailable', pages: [2] })
    expect(p.page_routes).toEqual([{ page: 2, route: 'text', reasons: ['smartart', 'no_render'] }])
    expect(p.chunks.map((c) => c.id)).toEqual(['slide1_chunk1', 'slide1_chunk2', 'slide1_chunk3', 'slide1_chunk4', 'slide1_chunk5', 'slide2_chunk1'])
  })

  it('[R-ING-22] re-ingesting rebuilds identical text, chunk ids and fingerprints', async () => {
    const first = await ingestAll()
    const snapshot = await Promise.all(first.metas.map(async (m) => ({ id: m.id, text: await textOf(m), chunks: m.chunks })))
    for (const f of ['raw/study.docx', 'raw/study.xlsx', 'raw/study.pptx']) first.p.enqueue(f, { reingest: true })
    await first.p.whenIdle()
    const again = await listMetas(dir)
    for (const s of snapshot) {
      const m = again.find((x) => x.id === s.id)!
      expect(await textOf(m)).toBe(s.text)
      expect(m.chunks).toEqual(s.chunks)
    }
  })

  it('[R-ING-22] a damaged file fails cleanly and the same path indexes after it is replaced', async () => {
    await writeFiles(dir, { 'raw/a.docx': 'broken', 'raw/b.xlsx': 'broken', 'raw/c.pptx': 'broken' })
    const p = pipeline()
    for (const f of ['raw/a.docx', 'raw/b.xlsx', 'raw/c.pptx']) p.enqueue(f)
    await p.whenIdle()
    expect(statuses.at(-1)!.map((s) => [s.file, s.state]).sort()).toEqual([['raw/a.docx', 'failed'], ['raw/b.xlsx', 'failed'], ['raw/c.pptx', 'failed']])
    expect(await listMetas(dir)).toEqual([])
    await writeFile(join(dir, 'raw/a.docx'), await docx())
    await writeFile(join(dir, 'raw/b.xlsx'), await xlsx())
    await writeFile(join(dir, 'raw/c.pptx'), await pptx())
    for (const f of ['raw/a.docx', 'raw/b.xlsx', 'raw/c.pptx']) p.enqueue(f)
    await p.whenIdle()
    expect((await listMetas(dir)).map((m) => m.kind).sort()).toEqual(['docx', 'pptx', 'xlsx'])
    expect(statuses.at(-1)).toEqual([])
  })
})

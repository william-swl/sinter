// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { rawKind } from '../../../src/main/ingest/detect'
import { sha256 } from '../../../src/main/fs/internal-writes'
import { pptxToIndex } from '../../../src/main/ingest/pptx'
import { makePptx } from '../../fixtures/make-pptx'

const deck = () =>
  makePptx([
    {
      objects: [
        { type: 'title', text: 'Binding affinity by format' },
        { type: 'text', text: ['CrossMab keeps the lowest KD.', 'Second line.'] },
        { type: 'table', rows: [['Format', 'KD (nM)'], ['KiH', '12.5'], ['Cross|Mab', '3.0']] },
        { type: 'chart', title: 'KD', categories: ['KiH', 'CrossMab'], series: [{ name: 'KD', values: [12.5, 3] }] }
      ],
      notes: 'Mention the third assay was run in duplicate.'
    },
    { objects: [{ type: 'title', text: 'Rollout plan' }, { type: 'smartart' }, { type: 'connector' }, { type: 'picture' }], hidden: true },
    { objects: [{ type: 'group', objects: [{ type: 'text', text: 'Grouped text' }] }] }
  ])

describe('PPTX parsing', () => {
  it('[R-ING-01] classifies .pptx as its own kind', () => {
    expect(rawKind('a.PPTX')).toBe('pptx')
  })

  it('[R-ING-19] reads objects in slide order with notes, native tables and chart values', async () => {
    const out = await pptxToIndex(await deck())
    expect(out.sections.map((s) => s.title)).toEqual(['Slide 1 · Binding affinity by format', 'Slide 2 · Rollout plan (hidden)', 'Slide 3'])
    expect(out.text).toContain('Title: Binding affinity by format')
    expect(out.text).toContain('Text: CrossMab keeps the lowest KD.\nSecond line.')
    expect(out.text).toContain('| Cross\\|Mab | 3.0 |')
    expect(out.text).toContain('Chart: KD (bar)\n| Category | KD |\n| --- | --- |\n| KiH | 12.5 |\n| CrossMab | 3 |')
    expect(out.text).toContain('Notes: Mention the third assay was run in duplicate.')
    expect(out.text).toContain('Grouped text')
  })

  it('[R-ING-19] follows presentation order, not file order', async () => {
    const book = await makePptx([{ objects: [{ type: 'title', text: 'First file' }] }, { objects: [{ type: 'title', text: 'Second file' }] }], { order: [2, 1] })
    const out = await pptxToIndex(book)
    expect(out.sections.map((s) => s.title)).toEqual(['Slide 1 · Second file', 'Slide 2 · First file'])
  })

  it('[R-ING-19] marks a chart series whose cache is incomplete', async () => {
    const book = await makePptx([{ objects: [{ type: 'chart', categories: ['a', 'b', 'c'], series: [{ name: 'S', values: [1, 2], ptCount: 3 }] }] }])
    const out = await pptxToIndex(book)
    expect(out.text).toContain('Chart: chart (bar)')
    expect(out.text).toContain('S (incomplete cache)')
  })

  it('[R-ING-19] reads category labels stored as a multi-level cache (as PowerPoint-style writers do)', async () => {
    const book = await makePptx([{ objects: [{ type: 'chart', multiLevel: true, categories: ['KiH', 'CrossMab'], series: [{ name: 'KD', values: [12.5, 3] }] }] }])
    expect((await pptxToIndex(book)).text).toContain('| KiH | 12.5 |\n| CrossMab | 3 |')
  })

  it('[R-ING-20] cites one object per chunk with the slide number and per-slide risks', async () => {
    const out = await pptxToIndex(await deck())
    expect(out.chunks.map((c) => c.id)).toEqual(['slide1_chunk1', 'slide1_chunk2', 'slide1_chunk3', 'slide1_chunk4', 'slide1_chunk5', 'slide2_chunk1', 'slide3_chunk1'])
    expect(out.chunks.map((c) => c.page)).toEqual([1, 1, 1, 1, 1, 2, 3])
    expect(out.chunks.map((c) => c.kind)).toEqual(['paragraph', 'paragraph', 'table', 'table', 'paragraph', 'paragraph', 'paragraph'])
    const text = out.chunks[1]!
    expect(out.text.slice(text.start, text.end)).toBe('Text: CrossMab keeps the lowest KD.\nSecond line.')
    expect(out.text.slice(out.chunks[4]!.start, out.chunks[4]!.end)).toBe('Notes: Mention the third assay was run in duplicate.')
    expect(text.fingerprint).toBe(sha256(out.text.slice(text.start, text.end)).slice(0, 16))
    expect(out.page_routes).toEqual([{ page: 2, route: 'text', reasons: ['smartart', 'connectors', 'pictures'] }])
  })

  it('[R-ING-20] splits an over-long text object without losing text', async () => {
    const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ')
    const out = await pptxToIndex(await makePptx([{ objects: [{ type: 'text', text: long }] }]))
    expect(out.chunks.length).toBeGreaterThan(1)
    expect(out.chunks.every((c) => c.end - c.start <= 4000)).toBe(true)
    expect(out.chunks.map((c) => out.text.slice(c.start, c.end)).join(' ').replace(/Text: /, '')).toBe(long)
  })

  it('[R-ING-21] reports slides, adds a visual transcript as its own object and marks slides that could not be rendered', async () => {
    const book = await deck()
    const plain = await pptxToIndex(book)
    expect(plain.slides).toEqual([
      { number: 1, hidden: false, risks: [] },
      { number: 2, hidden: true, risks: ['smartart', 'connectors', 'pictures'] },
      { number: 3, hidden: false, risks: [] }
    ])
    const seen = await pptxToIndex(book, { visual: new Map([[2, '| Step | Owner |\n| --- | --- |\n| Pilot | Ana |']]) })
    const visual = seen.chunks.find((c) => c.id === 'slide2_chunk2')!
    expect(seen.text.slice(visual.start, visual.end)).toBe('Visual: | Step | Owner |\n| --- | --- |\n| Pilot | Ana |')
    expect(seen.page_routes).toEqual([{ page: 2, route: 'vision', reasons: ['smartart', 'connectors', 'pictures'] }])
    const degraded = await pptxToIndex(book, { notRendered: [2] })
    expect(degraded.page_routes).toEqual([{ page: 2, route: 'text', reasons: ['smartart', 'connectors', 'pictures', 'no_render'] }])
  })

  it('[R-ING-21] a slide with only a diagram becomes citable once its transcript exists', async () => {
    const book = await makePptx([{ objects: [{ type: 'text', text: 'Intro' }] }, { objects: [{ type: 'smartart' }] }])
    expect((await pptxToIndex(book)).sections).toHaveLength(1)
    const out = await pptxToIndex(book, { visual: new Map([[2, 'Pilot → Launch']]) })
    expect(out.sections.map((s) => s.title)).toEqual(['Slide 1', 'Slide 2'])
    expect(out.chunks.map((c) => c.id)).toEqual(['slide1_chunk1', 'slide2_chunk1'])
  })

  it('[R-ING-19] a deck without any native text is rejected', async () => {
    await expect(pptxToIndex(await makePptx([{ objects: [{ type: 'picture' }] }]))).rejects.toThrow(/no native text/)
  })

  it('[R-ING-16] rejects non-packages, missing presentation, unsafe paths, escaping relationships and oversize', async () => {
    await expect(pptxToIndex(Buffer.from('nope'))).rejects.toThrow(/not a valid PPTX/)
    const bare = new JSZip()
    bare.file('x.txt', 'x')
    await expect(pptxToIndex(await bare.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/ppt\/presentation\.xml/)
    const book = await deck()
    const evil = await JSZip.loadAsync(book)
    evil.file('../evil.xml', 'x')
    await expect(pptxToIndex(await evil.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/unsafe path/)
    const escaping = await JSZip.loadAsync(book)
    const rels = await escaping.file('ppt/_rels/presentation.xml.rels')!.async('string')
    escaping.file('ppt/_rels/presentation.xml.rels', rels.replace('slides/slide1.xml', '../docProps/core.xml'))
    await expect(pptxToIndex(await escaping.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/outside ppt\//)
    await expect(pptxToIndex(book, { maxUncompressedBytes: 200 })).rejects.toThrow(/too large/)
  })
})

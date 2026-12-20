// @vitest-environment node
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RawCacheMeta } from '../../../src/shared/schema'
import { sha256 } from '../../../src/main/fs/internal-writes'
import { parseCitations, readSourceOutline, readSourcePassage, resolveCitations } from '../../../src/main/ingest/citations'
import { tempDir, writeFiles } from '../helpers'

describe('citations', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  const body = 'The CH3 interface forms a knob into hole.'
  const meta = (source: string, bytes: string, over: Partial<RawCacheMeta> = {}): RawCacheMeta => ({
    id: sha256(bytes).slice(0, 16),
    source,
    aliases: [],
    sha256: sha256(bytes),
    kind: 'pdf',
    mode: 'text',
    title: 'Paper',
    pages: 12,
    vision_pages: [],
    page_routes: [],
    chunks: [{ id: 'p12_chunk3', section_id: 's1', page: 12, start: 0, end: body.length, kind: 'paragraph', fingerprint: sha256(body).slice(0, 16) }],
    parser_version: 2,
    sections: [{ id: 's1', title: 'Interface', start: 0, end: body.length, summary: '' }],
    kickoff_done: true,
    created_at: '2026-12-12T00:00:00Z',
    ...over
  })

  async function cache(source: string, bytes: string, over: Partial<RawCacheMeta> = {}, text = body) {
    const m = meta(source, bytes, over)
    await writeFiles(dir, {
      [source]: bytes,
      [`.workbench/raw_cache/${m.id}/meta.json`]: JSON.stringify(m),
      [`.workbench/raw_cache/${m.id}/text.md`]: text
    })
    return m
  }

  it('[R-ING-14] parses readable anchors and ignores malformed or duplicate ones', () => {
    expect(parseCitations('A [^raw/paper.pdf#p12_chunk3], B [^raw/paper.pdf#p12_chunk3], C [^raw/my paper.pdf#s1_chunk1], D [^broken]')).toEqual([
      { raw: '[^raw/paper.pdf#p12_chunk3]', source: 'raw/paper.pdf', chunkId: 'p12_chunk3' },
      { raw: '[^raw/my paper.pdf#s1_chunk1]', source: 'raw/my paper.pdf', chunkId: 's1_chunk1' }
    ])
  })

  it('[R-ING-14] a file name with spaces is one anchor, and an anchor never spans lines', () => {
    expect(parseCitations('See [^raw/Q4 Report.pdf#p3_chunk1].')).toEqual([{ raw: '[^raw/Q4 Report.pdf#p3_chunk1]', source: 'raw/Q4 Report.pdf', chunkId: 'p3_chunk1' }])
    expect(parseCitations('[^raw/a.pdf\nb#p1_chunk1]')).toEqual([])
  })

  it('[R-ING-14] resolves a valid chunk with its page and accepts aliases', async () => {
    const m = await cache('raw/paper.pdf', 'PDF', { aliases: ['raw/copy.pdf'] })
    await writeFile(join(dir, 'raw/copy.pdf'), 'PDF')
    expect(await resolveCitations(dir, 'Use [^raw/paper.pdf#p12_chunk3] and [^raw/copy.pdf#p12_chunk3].')).toEqual([
      { raw: '[^raw/paper.pdf#p12_chunk3]', source: 'raw/paper.pdf', chunkId: 'p12_chunk3', page: 12, status: 'valid' },
      { raw: '[^raw/copy.pdf#p12_chunk3]', source: 'raw/copy.pdf', chunkId: 'p12_chunk3', page: 12, status: 'valid' }
    ])
    expect(m.page_routes).toEqual([])
  })

  it('[R-ING-14] reports missing source, missing chunk, changed cache text and changed source bytes', async () => {
    const m = await cache('raw/paper.pdf', 'PDF')
    expect(await resolveCitations(dir, '[^raw/other.pdf#p12_chunk3]')).toEqual([
      { raw: '[^raw/other.pdf#p12_chunk3]', source: 'raw/other.pdf', chunkId: 'p12_chunk3', page: null, status: 'source_missing' }
    ])
    expect(await resolveCitations(dir, '[^raw/paper.pdf#p1_chunk1]')).toEqual([
      { raw: '[^raw/paper.pdf#p1_chunk1]', source: 'raw/paper.pdf', chunkId: 'p1_chunk1', page: null, status: 'chunk_missing' }
    ])
    await writeFile(join(dir, '.workbench/raw_cache', m.id, 'text.md'), 'different text')
    expect((await resolveCitations(dir, '[^raw/paper.pdf#p12_chunk3]'))[0]).toMatchObject({ page: 12, status: 'fingerprint_changed' })
    await writeFile(join(dir, '.workbench/raw_cache', m.id, 'text.md'), body)
    await writeFile(join(dir, 'raw/paper.pdf'), 'PDF-CHANGED')
    expect((await resolveCitations(dir, '[^raw/paper.pdf#p12_chunk3]'))[0]).toMatchObject({ page: 12, status: 'source_changed' })
    await rm(join(dir, 'raw/paper.pdf'))
    expect((await resolveCitations(dir, '[^raw/paper.pdf#p12_chunk3]'))[0]).toMatchObject({ page: 12, status: 'source_missing' })
  })

  it('[R-ING-14] reports the extraction method of the cited page in a mixed PDF', async () => {
    const source = 'raw/paper.pdf'
    const chunk = meta(source, 'PDF').chunks[0]!
    await cache(source, 'PDF', {
      mode: 'mixed',
      vision_pages: [11],
      page_routes: [
        { page: 11, route: 'vision', reasons: ['missing_text', 'images'] },
        { page: 12, route: 'text', reasons: ['columns'] }
      ],
      chunks: [chunk, { ...chunk, id: 'p11_chunk1', page: 11 }]
    })
    expect(await readSourcePassage(dir, source, 'p12_chunk3')).toMatchObject({ page: 12, extraction: 'text', status: 'valid', risk: ['columns'] })
    expect(await readSourceOutline(dir, source)).toMatchObject({ source, chunks: [{ id: 'p12_chunk3', page: 12 }, { id: 'p11_chunk1', page: 11 }] })
    expect(await readSourceOutline(dir, 'raw/none.pdf')).toBeNull()
    expect(await readSourcePassage(dir, source, 'p11_chunk1')).toMatchObject({ page: 11, extraction: 'vision', status: 'valid', risk: ['missing_text', 'images'] })
  })
})

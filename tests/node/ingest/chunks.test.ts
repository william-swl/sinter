// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildChunks, chunkAnchor, chunkText, MAX_CHUNK_CHARS } from '../../../src/main/ingest/chunks'
import type { Section } from '../../../src/main/ingest/sections'

const section = (id: string, start: number, end: number): Section => ({ id, title: id, start, end, summary: '' })

describe('retrieval chunks', () => {
  it('[R-ING-12] splits a PDF section into paragraph chunks with page-based ids and exact offsets', () => {
    const text = '# Intro\nfirst paragraph.\n\nsecond paragraph.'
    const chunks = buildChunks(text, [section('s1', 0, text.length)], [{ page: 1, start: 0, end: text.length }])
    expect(chunks.map((c) => c.id)).toEqual(['p1_chunk1', 'p1_chunk2'])
    expect(chunks.map((c) => text.slice(c.start, c.end))).toEqual(['# Intro\nfirst paragraph.', 'second paragraph.'])
    expect(chunks.map((c) => c.page)).toEqual([1, 1])
    expect(chunks.every((c) => c.section_id === 's1' && c.fingerprint.length === 16)).toBe(true)
  })

  it('[R-ING-12] over-long paragraphs become contiguous chunks no larger than 4000 characters', () => {
    const paragraph = Array.from({ length: 1800 }, (_, i) => `word${i}`).join(' ')
    const text = paragraph
    const chunks = buildChunks(text, [section('s1', 0, text.length)])
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.end - chunk.start).toBeLessThanOrEqual(MAX_CHUNK_CHARS)
    expect(chunks.map((c) => text.slice(c.start, c.end)).join(' ').replace(/\s+/g, ' ')).toBe(paragraph)
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.start).toBeGreaterThanOrEqual(chunks[i - 1]!.end)
  })

  it('[R-ING-12] uses section ids for non-PDF sources and preserves table/formula kinds', () => {
    const text = '| a | b |\n| - | - |\n\nE = m c^2'
    const chunks = buildChunks(text, [section('s2', 0, text.length)])
    expect(chunks.map((c) => c.id)).toEqual(['s2_chunk1', 's2_chunk2'])
    expect(chunks.map((c) => c.kind)).toEqual(['table', 'formula'])
    expect(chunkText(text, chunks[1]!)).toBe('E = m c^2')
    expect(chunkAnchor('raw/paper.pdf', chunks[1]!)).toBe('[^raw/paper.pdf#s2_chunk2]')
  })

  it('[R-ING-12] fingerprints are deterministic and change with the text', () => {
    const a = buildChunks('alpha', [section('s1', 0, 5)])
    const b = buildChunks('alpha', [section('s1', 0, 5)])
    const c = buildChunks('alphA', [section('s1', 0, 5)])
    expect(a[0]!.fingerprint).toBe(b[0]!.fingerprint)
    expect(a[0]!.fingerprint).not.toBe(c[0]!.fingerprint)
  })
})

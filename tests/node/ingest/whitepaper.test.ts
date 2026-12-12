// @vitest-environment node
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sha256 } from '../../../src/main/fs/internal-writes'
import { buildChunks } from '../../../src/main/ingest/chunks'
import { assessPdf, extractPdf, pdfLines } from '../../../src/main/ingest/pdf'
import { splitByHeadings } from '../../../src/main/ingest/sections'

/** Optional real-sample regression; CI uses the synthetic fixtures and skips when the file is absent. */
const PDF = process.env.SINTER_ACCEPTANCE_PDF ?? join(process.env.HOME ?? '', 'Documents/Sinter-Acceptance/2026-12-12-yBXfVa/project/raw/bitcoin.pdf')

describe.skipIf(!existsSync(PDF))('Bitcoin whitepaper acceptance sample', () => {
  it('[R-ING-05] lists title, abstract, sections 1–12 and references in order without formula headings', async () => {
    const bytes = await readFile(PDF)
    expect(sha256(bytes).slice(0, 16)).toBe('b1674191a88ec5cd')
    const doc = await extractPdf(new Uint8Array(bytes))
    const lines = pdfLines(doc.pages, new Map(), doc.outline)
    const split = splitByHeadings(lines.lines)
    expect(split.sections.map((s) => s.title)).toEqual([
      'Bitcoin: A Peer-to-Peer Electronic Cash System',
      'Abstract',
      '1. Introduction',
      '2. Transactions',
      '3. Timestamp Server',
      '4. Proof-of-Work',
      '5. Network',
      '6. Incentive',
      '7. Reclaiming Disk Space',
      '8. Simplified Payment Verification',
      '9. Combining and Splitting Value',
      '10. Privacy',
      '11. Calculations',
      '12. Conclusion',
      'References'
    ])
    expect(split.sections.every((s) => !/[=∑∏∫√]/.test(s.title))).toBe(true)
  })

  it('[R-ING-06] routes only the diagram pages to vision and keeps recoverable text local', async () => {
    const doc = await extractPdf(new Uint8Array(await readFile(PDF)))
    expect(assessPdf(doc.pages).visionPages).toEqual([2, 5])
  })

  it('[R-ING-12] keeps the references in the final chunk and never exceeds 4000 characters', async () => {
    const doc = await extractPdf(new Uint8Array(await readFile(PDF)))
    const lines = pdfLines(doc.pages, new Map(), doc.outline)
    const split = splitByHeadings(lines.lines)
    const chunks = buildChunks(split.text, split.sections, lines.pageRanges)
    expect(chunks.every((c) => c.end - c.start <= 4000)).toBe(true)
    const tail = chunks.at(-1)!
    expect(split.text.slice(tail.start, tail.end)).toContain('References')
    expect(split.text.slice(tail.start, tail.end)).toContain('b-money')
  })
})

// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { rawKind } from '../../../src/main/ingest/detect'
import { docxToMarkdown } from '../../../src/main/ingest/docx'
import { buildChunks } from '../../../src/main/ingest/chunks'
import { markdownSections } from '../../../src/main/ingest/sections'
import { makeDocx } from '../../fixtures/make-docx'

const blocks = [
  { style: 'Heading1', text: 'Bispecific assembly' },
  { text: 'Intro paragraph.' },
  { style: 'Heading2', text: 'Heavy chains' },
  { text: 'A protrusion fits the cavity.', footnote: 'Ridgway et al., 1996.' },
  { style: 'Heading4', text: 'Deep detail' },
  { text: 'Fourth level body.' }
]
const table = [
  ['Variant', 'KD (nM)'],
  ['KiH', '12.5'],
  ['CrossMab', '3.0']
]

describe('DOCX parsing', () => {
  it('[R-ING-01] classifies .docx as its own kind', () => {
    expect(rawKind('a.DOCX')).toBe('docx')
  })

  it('[R-ING-15] keeps H1–H6 as sections, footnotes in the text and tables as rows', async () => {
    const { title, markdown } = await docxToMarkdown(await makeDocx(blocks, table), 'doc.docx')
    expect(title).toBe('Bispecific assembly')
    const split = markdownSections(markdown, title, 6)
    expect(split.sections.map((s) => s.title)).toEqual(['Bispecific assembly', 'Heavy chains', 'Deep detail'])
    expect(markdown).toContain('A protrusion fits the cavity.')
    expect(markdown).toContain('Ridgway et al., 1996.')
    expect(markdown).not.toContain('↑')
    expect(markdown).toMatch(/\| Variant \| KD \(nM\) \|/)
    expect(markdown).toMatch(/\| CrossMab \| 3\.0 \|/)
    const chunks = buildChunks(split.text, split.sections)
    expect(chunks.every((c) => c.page === null)).toBe(true)
    expect(chunks.map((c) => c.id)).toContain('s2_chunk1')
    expect(chunks.find((c) => c.kind === 'table')).toBeTruthy()
  })

  it('[R-ING-15] falls back to the file name without a heading and never embeds images', async () => {
    const zip = await JSZip.loadAsync(await makeDocx([{ text: 'Only body.' }]))
    const { title, markdown } = await docxToMarkdown(await zip.generateAsync({ type: 'nodebuffer' }), 'plain.docx')
    expect(title).toBe('plain.docx')
    expect(markdown).not.toContain('data:')
  })

  it('[R-ING-16] rejects bytes that are not a DOCX package', async () => {
    await expect(docxToMarkdown(Buffer.from('not a zip'), 'x.docx')).rejects.toThrow(/not a valid DOCX/)
    const zip = new JSZip()
    zip.file('hello.txt', 'hi')
    await expect(docxToMarkdown(await zip.generateAsync({ type: 'nodebuffer' }), 'x.docx')).rejects.toThrow(/word\/document\.xml/)
  })

  it('[R-ING-16] rejects paths that escape the package and oversized expansions', async () => {
    const zip = await JSZip.loadAsync(await makeDocx(blocks))
    zip.file('../evil.xml', 'x')
    await expect(docxToMarkdown(await zip.generateAsync({ type: 'nodebuffer' }), 'x.docx')).rejects.toThrow(/unsafe path/)
    await expect(docxToMarkdown(await makeDocx(blocks), 'x.docx', { maxUncompressedBytes: 200 })).rejects.toThrow(/too large/)
  })
})

// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { rawKind } from '../../../src/main/ingest/detect'
import { htmlToMarkdown } from '../../../src/main/ingest/html'
import { assessPdf, disorderRate, extractPdf, garbledRate, groupLines, pdfLines, renderPages, type PdfPage } from '../../../src/main/ingest/pdf'
import { markdownSections, sectionText, splitByHeadings } from '../../../src/main/ingest/sections'
import { makePdf, scrambledPage, textPage, twoColumnPage } from '../../fixtures/make-pdf'

describe('routing by type', () => {
  it('[R-ING-01] classifies by extension', () => {
    expect(['a.PDF', 'b.htm', 'c.html', 'd.md', 'e.txt', 'f.py', 'g.sql', 'h.docx'].map(rawKind)).toEqual(['pdf', 'web', 'web', 'text', 'text', 'code', 'code', 'other'])
  })
})

describe('web pages', () => {
  it('[R-ING-03] extracts the article as Markdown and its title', () => {
    const html = `<html><head><title>Site · Article</title></head><body>
      <nav><a href="/">Home</a> <a href="/about">About</a></nav>
      <article><h1>Knobs into holes</h1>
      <p>${'Heavy chain heterodimerization relies on complementary CH3 mutations. '.repeat(8)}</p>
      <h2>Light chains</h2><p>${'Light chains may still mispair without CrossMab or a common light chain. '.repeat(8)}</p>
      <pre><code>T366W / T366S:L368A:Y407V</code></pre></article>
      <footer>Copyright</footer></body></html>`
    const { title, markdown } = htmlToMarkdown(html, 'page.html')
    expect(title).toMatch(/Knobs into holes|Site · Article/)
    expect(markdown).toContain('## Light chains')
    expect(markdown).toContain('```\nT366W / T366S:L368A:Y407V\n```')
    expect(markdown).not.toContain('Copyright')
  })

  it('[R-ING-03] falls back to body text and the <title> when Readability finds nothing', () => {
    expect(htmlToMarkdown('<html><head><title>Tiny</title></head><body><p>just a line</p></body></html>', 'x.html')).toEqual({ title: 'Tiny', markdown: 'just a line' })
    expect(htmlToMarkdown('<p>no title</p>', 'x.html').title).toBe('x.html')
  })
})

describe('section splitting', () => {
  it('[R-ING-05] splits Markdown by #..### headings with exact offsets and a front-matter section', () => {
    const md = 'Intro line\n# One\nalpha\n## Two\nbeta\n#### not a heading\n### Three\ngamma'
    const { text, sections } = markdownSections(md, 'Doc')
    expect(sections.map((s) => s.title)).toEqual(['(front matter)', 'One', 'Two', 'Three'])
    expect(sections.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4'])
    expect(sectionText(text, sections[2]!)).toBe('## Two\nbeta\n#### not a heading')
    expect(sectionText(text, sections[3]!)).toBe('### Three\ngamma')
  })

  it('[R-ING-05] a document without headings is one section titled after the document', () => {
    expect(markdownSections('plain\ntext', 'notes.txt').sections).toEqual([{ id: 's1', title: 'notes.txt', start: 0, end: 10, summary: '' }])
    expect(splitByHeadings([{ text: 'a', heading: false }]).sections).toEqual([])
  })
})

describe('PDF text layer', () => {
  it('[R-ING-04] groups items on the same baseline (±2 pt) into lines', () => {
    expect(
      groupLines([
        { x: 72, y: 700, size: 10, text: 'Hello' },
        { x: 110, y: 701.5, size: 12, text: 'world' },
        { x: 72, y: 686, size: 10, text: 'next' },
        { x: 80, y: 686, size: 10, text: '   ' }
      ])
    ).toEqual([
      { text: 'Hello world', size: 12 },
      { text: 'next', size: 10 }
    ])
  })

  it('[R-ING-04] reads pages, lines and font sizes from a real PDF', async () => {
    const pages = await extractPdf(makePdf([textPage('Introduction', 3), textPage('Methods', 3)]))
    expect(pages).toHaveLength(2)
    expect(pages[0]!.lines[0]).toEqual({ text: 'Introduction', size: 18 })
    expect(pages[0]!.lines[1]!.text).toMatch(/^Bispecific antibodies .* line 1\.$/)
    expect(pages[1]!.lines[0]!.text).toBe('Methods')
  })

  it('[R-ING-05] PDF headings come from font size; without headings each page is a section', async () => {
    const pages = await extractPdf(makePdf([textPage('Introduction', 3), textPage('Methods', 3)]))
    const split = splitByHeadings(pdfLines(pages).lines)
    expect(split.sections.map((s) => s.title)).toEqual(['Introduction', 'Methods'])
    expect(sectionText(split.text, split.sections[1]!)).toMatch(/^Methods\nBispecific/)
  })
})

const page = (n: number, chars: number, items: PdfPage['items'] = []): PdfPage => ({ number: n, width: 612, items, lines: [{ text: 'x'.repeat(chars), size: 10 }], chars })

describe('complex PDF detection', () => {
  it('[R-ING-06] a single page under 200 characters goes to vision alone', () => {
    const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, i === 2 ? 40 : 900))
    expect(assessPdf(pages)).toMatchObject({ visionPages: [3], reason: 'missing_text' })
  })

  it('[R-ING-06] 30% or more pages without text sends the whole document', () => {
    const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, i < 3 ? 10 : 900))
    expect(assessPdf(pages)).toMatchObject({ visionPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], reason: 'mostly_scanned' })
    expect(assessPdf(Array.from({ length: 10 }, (_, i) => page(i + 1, i < 2 ? 10 : 900))).reason).toBe('missing_text')
  })

  it('[R-ING-06] disorder rate counts upward jumps but not column changes', async () => {
    const clean = await extractPdf(makePdf([twoColumnPage()]))
    expect(disorderRate(clean)).toBe(0)
    const scrambled = await extractPdf(makePdf([scrambledPage()]))
    expect(disorderRate(scrambled)).toBeGreaterThan(0.1)
    expect(assessPdf(scrambled.map((p) => ({ ...p, chars: 900 }))).reason).toBe('disorder')
  })

  it('[R-ING-06] garbled rate counts replacement, private-use and math-alphanumeric characters', () => {
    const p = (text: string): PdfPage => ({ number: 1, width: 612, items: [], lines: [{ text, size: 10 }], chars: 900 })
    expect(garbledRate([p('abcdefghij')])).toBe(0)
    expect(garbledRate([p('abcdefghi\uFFFD')])).toBeCloseTo(0.1, 5)
    expect(garbledRate([p('a\uE001 b \u{1D431}\u{1D432}')])).toBeCloseTo(3 / 5, 5)
    expect(assessPdf([p('x'.repeat(190) + '\uFFFD'.repeat(12))]).reason).toBe('garbled')
  })

  it('[R-ING-07] renders requested pages to PNG', async () => {
    const images = await renderPages(makePdf([textPage('One', 2), []]), [2])
    const png = images.get(2)!
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.readUInt32BE(16)).toBe(1224) // 612 pt × 2
  })
})

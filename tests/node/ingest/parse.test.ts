// @vitest-environment node
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { describe, expect, it } from 'vitest'
import { rawKind } from '../../../src/main/ingest/detect'
import { splitFrontmatter } from '../../../src/main/fs/frontmatter'
import { decodeHtml, htmlToMarkdown, webPageToRaw, withProvenance } from '../../../src/main/ingest/html'
import {
  assessPage,
  assessPdf,
  disorderRate,
  extractPdf,
  garbledRate,
  groupLines,
  pdfLines,
  renderPages,
  type PdfPage
} from '../../../src/main/ingest/pdf'
import { classifyHeading, looksLikeFormula, markdownSections, sectionText, splitByHeadings } from '../../../src/main/ingest/sections'
import { formulaPage, makePdf, scrambledPage, textPage, twoColumnPage } from '../../fixtures/make-pdf'

describe('routing by type', () => {
  it('[R-ING-01] classifies by extension', () => {
    expect(['a.PDF', 'b.htm', 'c.html', 'd.md', 'e.txt', 'f.py', 'g.sql', 'h.ppt'].map(rawKind)).toEqual(['pdf', 'web', 'web', 'text', 'text', 'code', 'code', 'other'])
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

  it('[R-ING-03] the body-text fallback never contains script, style, noscript or template source', () => {
    const html = '<html><head><style>.a{color:red}</style></head><body><script>var secret = 1</script><noscript>enable js</noscript><template><b>tpl</b></template><p>visible</p></body></html>'
    const out = htmlToMarkdown(html, 'x.html').markdown
    expect(out).toBe('visible')
  })
})

describe('web page capture', () => {
  it('[R-ING-23] decodes the declared charset and prefixes the source, title and time as front matter', () => {
    const latin1 = Buffer.from('<html><head><meta charset="iso-8859-1"><title>Caf\u00e9</title></head><body><p>caf\u00e9 au lait</p></body></html>', 'latin1')
    expect(decodeHtml(latin1)).toContain('café au lait')
    expect(decodeHtml(Buffer.from('<p>\u00e9</p>', 'latin1'), 'text/html; charset=iso-8859-1')).toBe('<p>é</p>')
    expect(decodeHtml(Buffer.from('<p>x</p>'), 'text/html; charset=nonsense')).toBe('<p>x</p>')
    const page = webPageToRaw('<html><head><title>T: with colon</title></head><body><p>just a line</p></body></html>', { url: 'https://a.example/p?q=1', fallbackTitle: 'x', retrievedAt: '2026-12-13T09:00:00.000Z' })
    expect(page.markdown).toBe('---\nsource_url: https://a.example/p?q=1\ntitle: "T: with colon"\nretrieved_at: 2026-12-13T09:00:00.000Z\n---\n\njust a line\n')
    const split = splitFrontmatter(page.markdown)
    expect(split.body.trim()).toBe('just a line')
  })

  it('[R-ING-23] a captured page still splits into sections, with the provenance as the front-matter section', () => {
    const text = withProvenance('# One\nalpha\n## Two\nbeta', { source_url: 'https://a.example/', title: 'T', retrieved_at: '2026-12-13T09:00:00.000Z' })
    const { sections } = markdownSections(text, 'Doc')
    expect(sections.map((s) => s.title)).toEqual(['(front matter)', 'One', 'Two'])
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

  it('[R-ING-05] numbered section headings slightly larger than body count; abstract gets its own title', () => {
    expect(classifyHeading({ text: '1. Introduction', heading: false, size: 11.5 }, { bodySize: 10.1 })).toBe(true)
    expect(classifyHeading({ text: '1. a list item', heading: false, size: 10.1 }, { bodySize: 10.1 })).toBe(false)
    expect(classifyHeading({ text: '• bullet', heading: false, size: 11.5 }, { bodySize: 10.1 })).toBe(false)
    const split = splitByHeadings([
      { text: 'Paper title', heading: true },
      { text: 'Abstract. A short summary.', heading: true },
      { text: '1. Introduction', heading: true }
    ])
    expect(split.sections.map((s) => s.title)).toEqual(['Paper title', 'Abstract', '1. Introduction'])
  })
})

describe('PDF text layer', () => {
  it('[R-ING-04] groups items on the same baseline (±2 pt) into lines', () => {
    expect(
      groupLines([
        { x: 72, y: 700, size: 10, font: 'F1', bold: false, text: 'Hello' },
        { x: 110, y: 701.5, size: 12, font: 'F1', bold: false, text: 'world' },
        { x: 72, y: 686, size: 10, font: 'F1', bold: false, text: 'next' },
        { x: 80, y: 686, size: 10, font: 'F1', bold: false, text: '   ' }
      ])
    ).toEqual([
      { text: 'Hello world', size: 12, x: 72, endX: 137, y: 701.5, font: 'F1', bold: false },
      { text: 'next', size: 10, x: 72, endX: 90, y: 686, font: 'F1', bold: false }
    ])
  })

  it('[R-ING-04] keeps adjacent PDF glyph runs within the same word', () => {
    const font = { y: 700, size: 10, font: 'F1', bold: false }
    const [line] = groupLines([
      { ...font, x: 72, width: 7, text: 'B' },
      { ...font, x: 79, width: 34, text: 'idirectional' },
      { ...font, x: 116, width: 36, text: 'Encoder' }
    ])
    expect(line).toMatchObject({ text: 'Bidirectional Encoder', endX: 152 })
  })

  it('[R-ING-04] reads pages, lines, font sizes and the outline from a real PDF', async () => {
    const doc = await extractPdf(makePdf([textPage('Introduction', 3), textPage('Methods', 3)], [{ title: 'Methods', page: 2 }]))
    expect(doc.pages).toHaveLength(2)
    expect(doc.pages[0]!.lines[0]).toMatchObject({ text: 'Introduction', size: 18 })
    expect(doc.pages[0]!.lines[1]!.text).toMatch(/^Bispecific antibodies .* line 1\.$/)
    expect(doc.pages[1]!.lines[0]!.text).toBe('Methods')
    expect(doc.outline).toEqual([{ title: 'Methods', page: 2 }])
  })

  it('[R-ING-04] reads a two-column page in column order', async () => {
    const doc = await extractPdf(makePdf([twoColumnPage()]))
    expect(doc.pages[0]!.columns).toBe(2)
    const lines = doc.pages[0]!.lines
    expect(lines[0]!.x).toBe(72)
    expect(lines.at(-1)!.x).toBe(330)
    expect(lines[9]!.x).toBe(72)
    expect(lines[10]!.x).toBe(330)
  })

  it('[R-ING-04] reads narrow, staggered columns between a full-width header and footer', async () => {
    const left = Array.from({ length: 10 }, (_, i) => ({
      x: 72, y: 690 - i * 14 - (i >= 5 ? 32 : 0), size: 10, text: `Left ${i} begins after the shared meeting notes.`
    }))
    const right = Array.from({ length: 10 }, (_, i) => ({
      x: 302, y: 685 - i * 14 - (i >= 5 ? 32 : 0), size: 10, text: `Right ${i} records the schedule for the next day.`
    }))
    const header = { x: 115, y: 740, size: 18, text: 'Methods for Recording Observations across Two Teams' }
    const leftLead = { x: 100, y: 703, size: 10, text: 'Abstract' }
    const rightLead = { x: 316, y: 703, size: 10, text: 'The second column starts here.' }
    const banner = { x: 143, y: 618, size: 15, text: 'Results reviewed jointly by both teams' }
    const footer = { x: 290, y: 42, size: 10, text: '36' }
    const doc = await extractPdf(makePdf([[footer, header, leftLead, ...left, banner, rightLead, ...right]]))
    expect(doc.pages[0]!.columns).toBe(2)
    expect(doc.pages[0]!.lines.map((line) => line.text)).toEqual(
      [header, leftLead, ...left.slice(0, 5), rightLead, ...right.slice(0, 5), banner, ...left.slice(5), ...right.slice(5), footer].map((item) => item.text)
    )
  })

  it('[R-ING-05] PDF headings come from typography; without headings each page is a section', async () => {
    const doc = await extractPdf(makePdf([textPage('Introduction', 3), textPage('Methods', 3)]))
    const split = splitByHeadings(pdfLines(doc.pages).lines)
    expect(split.sections.map((s) => s.title)).toEqual(['Introduction', 'Methods'])
    expect(sectionText(split.text, split.sections[1]!)).toMatch(/^Methods\nBispecific/)
    const plain = await extractPdf(makePdf([[textPage('body only', 18)[1]!], [textPage('body only', 18)[1]!]]))
    expect(pdfLines(plain.pages).lines.some((l) => l.heading)).toBe(false)
  })

  it('[R-ING-05] recognizes a standalone Abstract line at body size', async () => {
    const doc = await extractPdf(makePdf([[{ x: 130, y: 740, size: 10, text: 'Abstract' }, ...textPage('Body', 8).slice(1)]]))
    expect(splitByHeadings(pdfLines(doc.pages).lines).sections.map((s) => s.title)).toEqual(['Abstract'])
  })

  it('[R-ING-05] an outline title marks a body-size line as a heading', async () => {
    const body = Array.from({ length: 12 }, (_, i) => ({ x: 72, y: 700 - i * 14, size: 10, text: `body line ${i}` }))
    const doc = await extractPdf(makePdf([[{ x: 72, y: 740, size: 10, text: 'Methods' }, ...body]], [{ title: 'Methods', page: 1 }]))
    const lines = pdfLines(doc.pages, new Map(), doc.outline).lines
    expect(lines.find((l) => l.text === 'Methods')!.heading).toBe(true)
  })

  it('[R-ING-05] large formulas and list lines are not headings', async () => {
    expect(looksLikeFormula('E = m c^2 + ∑ n_i')).toBe(true)
    expect(looksLikeFormula('\\frac{a}{b} = c')).toBe(true)
    expect(looksLikeFormula('Methods and materials')).toBe(false)
    expect(classifyHeading({ text: 'E = m c^2 + ∑ n_i', heading: false, size: 22, bold: false }, { bodySize: 10 })).toBe(false)
    expect(classifyHeading({ text: '• first item', heading: false, size: 11, bold: false }, { bodySize: 10 })).toBe(false)
    expect(classifyHeading({ text: 'Methods', heading: false, size: 18, bold: false }, { bodySize: 10 })).toBe(true)
    const doc = await extractPdf(makePdf([formulaPage()]))
    const titles = splitByHeadings(pdfLines(doc.pages).lines).sections.map((s) => s.title)
    expect(titles).toEqual(['Introduction'])
  })
})

const page = (n: number, chars: number, items: PdfPage['items'] = [], columns = 1): PdfPage => ({
  number: n,
  width: 612,
  height: 792,
  items,
  lines: [{ text: 'x'.repeat(chars), size: 10, x: 72, endX: 72 + chars, y: 700, font: 'F1', bold: false }],
  chars,
  columns,
  imageOps: 0,
  vectorOps: 0,
  invisibleTextOnly: false
})

describe('complex PDF detection', () => {
  it('[R-ING-06] routes each page independently: a single scan does not send the whole document', async () => {
    const pdf = await extractPdf(makePdf(Array.from({ length: 10 }, (_, i) => (i === 2 ? textPage('Scan', 1) : textPage(`Page ${i + 1}`, 18)))))
    const assessment = assessPdf(pdf.pages)
    expect(assessment.visionPages).toEqual([3])
    expect(assessment.pages.map((p) => p.route)).toEqual(['text', 'text', 'vision', 'text', 'text', 'text', 'text', 'text', 'text', 'text'])
    expect(assessment.pages[2]).toMatchObject({ route: 'vision', reasons: ['missing_text'] })
  })

  it('[R-ING-06] blank pages are skipped instead of sent to vision', () => {
    expect(assessPage(page(1, 0))).toMatchObject({ route: 'skip', reasons: ['blank'] })
  })

  it('[R-ING-06] sends image-only scans and drawings to vision while skipping a truly blank page', async () => {
    const doc = await extractPdf(makePdf([textPage('Body'), 'raster', 'blank', []]))
    expect(doc.pages[1]!.imageOps).toBeGreaterThan(0)
    expect(doc.pages[3]!.vectorOps).toBeGreaterThan(0)
    expect(assessPdf(doc.pages).pages.map(({ route, reasons }) => ({ route, reasons }))).toEqual([
      { route: 'text', reasons: [] },
      { route: 'vision', reasons: ['missing_text', 'images'] },
      { route: 'skip', reasons: ['blank'] },
      { route: 'vision', reasons: ['missing_text', 'vectors'] }
    ])
  })

  it('[R-ING-06] routes a scan with a long invisible OCR layer to vision and keeps visible text local', async () => {
    const ocr = textPage('OCR', 8).map((item) => ({ ...item, hidden: true }))
    const visible = textPage('Visible text', 8)
    const doc = await extractPdf(makePdf([
      { image: 'fax', text: ocr },
      { image: 'fax', text: [...ocr.slice(0, 1), ...visible.slice(1)] },
      ocr
    ]))
    expect(doc.pages[0]!.chars).toBeGreaterThan(200)
    expect(doc.pages[0]!.lines[0]!.text).toBe('OCR')
    expect(assessPdf(doc.pages).pages.map(({ route, reasons }) => ({ route, reasons }))).toEqual([
      { route: 'vision', reasons: ['images'] },
      { route: 'text', reasons: ['images'] },
      { route: 'text', reasons: [] }
    ])
  })

  it('[R-ING-06] disorder and garbled text send only the affected page', async () => {
    const clean = await extractPdf(makePdf([textPage('Introduction', 18)]))
    // LiteParse hands items back already in reading order, so a scrambled stream is built directly: the rate is a pure function of item order.
    const scrambledItems = scrambledPage().map((t) => ({ ...t, font: 'F1', bold: false }))
    const scrambled = { pages: [page(1, 900, scrambledItems)] }
    expect(disorderRate(scrambled.pages)).toBeGreaterThan(0.1)
    expect(assessPage(scrambled.pages[0]!)).toMatchObject({ route: 'vision', reasons: expect.arrayContaining(['disorder']) })
    const mixed = assessPdf([clean.pages[0]!, { ...scrambled.pages[0]!, number: 2 }])
    expect(mixed.visionPages).toEqual([2])
    const garbled = { ...page(3, 900), lines: [{ ...page(3, 900).lines[0]!, text: 'x'.repeat(190) + '\uFFFD'.repeat(12) }] }
    expect(assessPage(garbled)).toMatchObject({ route: 'vision', reasons: expect.arrayContaining(['garbled']) })
  })

  it('[R-ING-06] records columns, images, vectors and math instead of hiding them', () => {
    const p = { ...page(1, 900), columns: 2, imageOps: 1, vectorOps: 25, lines: [{ ...page(1, 900).lines[0]!, text: 'E = m c^2 + ∑ n_i' }] }
    expect(assessPage(p).reasons).toEqual(expect.arrayContaining(['columns', 'images', 'vectors', 'math']))
  })

  it('[R-ING-06] garbled rate counts replacement, private-use and math-alphanumeric characters', () => {
    const p = (text: string): PdfPage => ({ ...page(1, 900), lines: [{ ...page(1, 900).lines[0]!, text }] })
    expect(garbledRate([p('abcdefghij')])).toBe(0)
    expect(garbledRate([p('abcdefghi\uFFFD')])).toBeCloseTo(0.1, 5)
    expect(garbledRate([p('a\uE001 b \u{1D431}\u{1D432}')])).toBeCloseTo(3 / 5, 5)
  })

  it('[R-ING-07] renders requested pages to PNG', async () => {
    const images = await renderPages(makePdf([textPage('One', 2), []]), [2])
    const png = images.get(2)!
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.readUInt32BE(16)).toBe(1224) // 612 pt × 2
  })

  it('[R-ING-07] a page that would be too large is rendered at a scale that fits, and a cancelled render stops', async () => {
    const pdf = makePdf(['blank'])
    // 612 pt at 20x would be 12240 px: the scale is lowered before the bitmap is made.
    const big = (await renderPages(pdf, [1], 20)).get(1)!
    expect(big.readUInt32BE(16)).toBeLessThanOrEqual(8000)
    const stop = new AbortController()
    stop.abort()
    await expect(renderPages(pdf, [1], 2, stop.signal)).rejects.toThrow()
  })

  it('[R-ING-07] decodes a fax-compressed scan into its exact dark and light pixels', async () => {
    const [png] = (await renderPages(makePdf(['fax']), [1], 1)).values()
    const image = await loadImage(png!)
    const ctx = createCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    expect([...ctx.getImageData(306, 396, 1, 1).data]).toEqual([0, 0, 0, 255])
    expect([...ctx.getImageData(100, 396, 1, 1).data]).toEqual([255, 255, 255, 255])
  })
})

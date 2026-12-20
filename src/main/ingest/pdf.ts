import type { LiteParse, ParsedPage, TextItem } from '@llamaindex/liteparse'
import { bodyFontSize, classifyHeading, repeatedEdgeLines, type OutlineHeading, type SourceLine } from './sections'

/** R-ING-04 .. R-ING-07 */

export interface PdfItem {
  x: number
  y: number
  size: number
  width?: number
  font: string
  bold: boolean
  text: string
}

export interface PdfLine {
  text: string
  size: number
  x: number
  endX: number
  y: number
  font: string
  bold: boolean
}

export interface PdfPage {
  number: number
  width: number
  height: number
  items: PdfItem[]
  lines: PdfLine[]
  chars: number
  columns: number
  imageOps: number
  vectorOps: number
  invisibleTextOnly: boolean
}

export interface PdfDocument {
  pages: PdfPage[]
  outline: OutlineHeading[]
}

export const MIN_PAGE_CHARS = 200
export const SCANNED_SHARE = 0.3
export const MAX_DISORDER = 0.1
export const MAX_GARBLED = 0.05
export const HEADING_RATIO = 1.2
export const MAX_HEADING_LENGTH = 120
export const LINE_TOLERANCE_PT = 2
/** R-ING-04: PDFium through LiteParse is the only PDF reader; OCR is always off, because scanned pages go to the vision route (R-ING-07). */
async function parser(extra: ConstructorParameters<typeof LiteParse>[0] = {}): Promise<LiteParse> {
  const { LiteParse } = await import('@llamaindex/liteparse')
  return new LiteParse({ ocrEnabled: false, quiet: true, outputFormat: 'json', maxPages: 100_000, ...extra })
}

function itemEnd(item: PdfItem): number {
  return item.x + (item.width ?? Math.max(item.text.length * item.size * 0.45, item.size * 0.5))
}

function baselineRows(items: PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: PdfItem[][] = []
  for (const item of sorted) {
    if (!item.text.trim()) continue
    const last = rows.at(-1)
    if (last && last[0]!.y - item.y <= LINE_TOLERANCE_PT) last.push(item)
    else rows.push([item])
  }
  return rows
}

/** R-ING-04: reconstruct single-column lines top-to-bottom. */
export function groupLines(items: PdfItem[]): PdfLine[] {
  return baselineRows(items).map((row) => {
    const { y, font } = row[0]!
    const parts = row.sort((a, b) => a.x - b.x)
    const text = parts.map((part, i) => {
      const prev = parts[i - 1]
      const adjacent = prev?.width !== undefined && part.x - itemEnd(prev) <= prev.size * 0.12
      return prev && !adjacent ? ` ${part.text}` : part.text
    }).join('')
    return {
      text: text.replace(/\s+/g, ' ').trim(),
      size: Math.max(...parts.map((p) => p.size)),
      x: parts[0]!.x,
      endX: Math.max(...parts.map(itemEnd)),
      y,
      font,
      bold: parts.some((p) => p.bold)
    }
  })
}

function columnStart(items: PdfItem[], minX: number, maxX: number): PdfItem[] {
  const starts = new Map<number, PdfItem[]>()
  for (const item of items) {
    if (item.x < minX || item.x > maxX) continue
    const x = Math.round(item.x / LINE_TOLERANCE_PT)
    const band = starts.get(x)
    if (band) band.push(item)
    else starts.set(x, [item])
  }
  return [...starts.values()].sort((a, b) => b.length - a.length || a[0]!.x - b[0]!.x)[0] ?? []
}

function columnBand(items: PdfItem[], width: number) {
  const left = columnStart(items, 0, width * 0.35)
  const right = columnStart(items, width * 0.38, width * 0.68)
  if (left.length < 4 || right.length < 4 || right[0]!.x - left[0]!.x <= width * 0.22) return null
  const leftTop = Math.max(...left.map((i) => i.y))
  const leftBottom = Math.min(...left.map((i) => i.y))
  const rightTop = Math.max(...right.map((i) => i.y))
  const rightBottom = Math.min(...right.map((i) => i.y))
  const overlap = Math.min(leftTop, rightTop) - Math.max(leftBottom, rightBottom)
  if (overlap <= 0 || overlap < Math.min(leftTop - leftBottom, rightTop - rightBottom) * 0.5) return null
  const gutter = right[0]!.x - LINE_TOLERANCE_PT
  // A recurring start can also come from inline fragments in a single column.
  if (left.filter((i) => itemEnd(i) <= gutter).length < left.length * 0.8) return null
  // Include first and last lines with indented starts, outside the range of the recurring starts.
  const margin = Math.max(left[0]!.size, right[0]!.size) * 1.75
  return { gutter, top: Math.max(leftTop, rightTop) + margin, bottom: Math.min(leftBottom, rightBottom) - margin }
}

/** R-ING-04: read each band between full-width rows left column first. */
export function layoutPageItems(items: PdfItem[], width: number): { lines: PdfLine[]; columns: number } {
  const usable = items.filter((i) => i.text.trim())
  if (!usable.length) return { lines: [], columns: 0 }
  const columns = columnBand(usable, width)
  if (!columns) return { lines: groupLines(usable), columns: 1 }

  const { gutter, top, bottom } = columns
  const lines: PdfLine[] = []
  let left: PdfItem[] = []
  let right: PdfItem[] = []
  const flushColumns = () => {
    lines.push(...groupLines(left), ...groupLines(right))
    left = []
    right = []
  }
  for (const row of baselineRows(usable)) {
    const { y } = row[0]!
    if (y > top || y < bottom || row.some((i) => i.x < gutter && itemEnd(i) > gutter)) {
      flushColumns()
      lines.push(...groupLines(row))
    } else {
      for (const item of row) (item.x < gutter ? left : right).push(item)
    }
  }
  flushColumns()
  return { lines, columns: 2 }
}

const BOLD_FONT = /bold|black|heavy|semibold|demi/i
/** Vector shapes and lines at which a page counts as a drawing (R-ING-06). */
export const MIN_VECTOR_OPS = 20

/** One LiteParse text item in the page model: PDF space (origin bottom-left, `y` is the baseline). */
function toItem(it: TextItem, height: number): PdfItem {
  const font = it.fontName ?? ''
  const size = it.fontHeight || it.fontSize || it.height
  return {
    x: it.x,
    y: height - it.y - (it.fontAscent ?? it.height * 0.8),
    size,
    width: it.width,
    font,
    bold: BOLD_FONT.test(font) || (it.fontWeight ?? 0) >= 600,
    text: it.text
  }
}

function toPage(page: ParsedPage): PdfPage {
  const items = page.textItems.map((it) => toItem(it, page.height))
  const { lines, columns } = layoutPageItems(items, page.width)
  const c = page.complexity
  return {
    number: page.pageNum,
    width: page.width,
    height: page.height,
    items,
    lines,
    chars: lines.reduce((s, l) => s + l.text.replace(/\s/g, '').length, 0),
    columns,
    // A full-page raster is not counted by LiteParse as an inline image, but it is what a scan is made of.
    imageOps: (c?.imageBlockCount ?? 0) + (c?.fullPageImage ? 1 : 0),
    vectorOps: (page.vectorGraphics?.shapes.length ?? 0) + (page.vectorGraphics?.lines.length ?? 0),
    invisibleTextOnly: !!c?.reasons.includes('invisible-text-layer')
  }
}

export async function extractPdf(bytes: Uint8Array): Promise<PdfDocument> {
  const result = await (await parser({ includeComplexity: true, extractVectorGraphics: true, extractTextMetadata: true })).parse(Buffer.from(bytes))
  return {
    pages: result.pages.map(toPage),
    outline: result.outline.map((o) => ({ title: o.title, page: o.pageIndex + 1 }))
  }
}

/** R-ING-06: share of adjacent item pairs that jump upward without a column change. */
export function disorderRate(pages: PdfPage[]): number {
  let pairs = 0
  let jumps = 0
  for (const page of pages) {
    const items = page.items.filter((i) => i.text.trim())
    for (let i = 1; i < items.length; i++) {
      const prev = items[i - 1]!
      const next = items[i]!
      pairs++
      const upward = next.y > prev.y + 1.5 * prev.size
      const columnChange = next.x - prev.x > 0.3 * page.width
      if (upward && !columnChange) jumps++
    }
  }
  return pairs ? jumps / pairs : 0
}

const GARBLED = /[\uFFFD\uE000-\uF8FF]|[\u{1D400}-\u{1D7FF}]/gu
const MATH = /[\u{1D400}-\u{1D7FF}=+−×÷±≈≠≤≥∞∑∏∫√∂∇∈∉⊂⊃∪∩→←↔]/gu

/** R-ING-06: share of non-whitespace characters that are replacement, private-use or math-alphanumeric. */
export function garbledRate(pages: PdfPage[]): number {
  const text = pages.flatMap((p) => p.lines.map((l) => l.text)).join('').replace(/\s/g, '')
  if (!text.length) return 0
  return (text.match(GARBLED)?.length ?? 0) / [...text].length
}

function pageGarbledRate(page: PdfPage): number {
  const text = page.lines.map((l) => l.text).join('').replace(/\s/g, '')
  if (!text.length) return 0
  return (text.match(GARBLED)?.length ?? 0) / [...text].length
}

function mathRate(page: PdfPage): number {
  const text = page.lines.map((l) => l.text).join('').replace(/\s/g, '')
  if (!text.length) return 0
  return (text.match(MATH)?.length ?? 0) / [...text].length
}

export type PageRoute = 'text' | 'vision' | 'skip'
export type PageRisk = 'blank' | 'missing_text' | 'disorder' | 'garbled' | 'math' | 'columns' | 'images' | 'vectors'

export interface PageAssessment {
  page: number
  route: PageRoute
  reasons: PageRisk[]
  chars: number
  disorder: number
  garbled: number
  math: number
  columns: number
  imageOps: number
  vectorOps: number
}

export interface PdfAssessment {
  pages: PageAssessment[]
  visionPages: number[]
  /** Kept for reporting; routing itself is per page (R-ING-06). */
  reason: 'per_page'
  disorder: number
  garbled: number
}

/** R-ING-06: assess every page independently. */
export function assessPage(page: PdfPage): PageAssessment {
  const reasons: PageRisk[] = []
  const disorder = (() => {
    const items = page.items.filter((i) => i.text.trim())
    let pairs = 0
    let jumps = 0
    for (let i = 1; i < items.length; i++) {
      const prev = items[i - 1]!
      const next = items[i]!
      pairs++
      if (next.y > prev.y + 1.5 * prev.size && next.x - prev.x <= 0.3 * page.width) jumps++
    }
    return pairs ? jumps / pairs : 0
  })()
  const garbled = pageGarbledRate(page)
  const math = mathRate(page)
  const blank = page.chars === 0 && page.imageOps === 0 && page.vectorOps === 0
  if (blank) reasons.push('blank')
  else {
    if (page.chars < MIN_PAGE_CHARS) reasons.push('missing_text')
    if (disorder > MAX_DISORDER) reasons.push('disorder')
    if (garbled > MAX_GARBLED) reasons.push('garbled')
    if (math > MAX_GARBLED) reasons.push('math')
    if (page.columns > 1) reasons.push('columns')
    if (page.imageOps > 0) reasons.push('images')
    if (page.vectorOps >= MIN_VECTOR_OPS || (page.chars === 0 && page.vectorOps > 0 && page.imageOps === 0)) reasons.push('vectors')
  }
  const scanWithOcr = page.imageOps > 0 && page.invisibleTextOnly
  const needsVision = scanWithOcr || reasons.some((r) => r === 'missing_text' || r === 'disorder' || r === 'garbled')
  const route: PageRoute = blank ? 'skip' : needsVision ? 'vision' : 'text'
  return { page: page.number, route, reasons, chars: page.chars, disorder, garbled, math, columns: page.columns, imageOps: page.imageOps, vectorOps: page.vectorOps }
}

export function assessPdf(pages: PdfPage[]): PdfAssessment {
  const assessed = pages.map(assessPage)
  return {
    pages: assessed,
    visionPages: assessed.filter((p) => p.route === 'vision').map((p) => p.page),
    reason: 'per_page',
    disorder: disorderRate(pages),
    garbled: garbledRate(pages)
  }
}

/**
 * R-ING-05 / R-ING-07: lines for the section splitter. Pages with a vision transcript use it (Markdown
 * headings count as headings); other pages use the text layer and the typography rules.
 */
export function pdfLines(
  pages: PdfPage[],
  transcripts: Map<number, string> = new Map(),
  outline: OutlineHeading[] = []
): { lines: SourceLine[]; pageStarts: number[]; pageRanges: { page: number; start: number; end: number }[] } {
  const source: SourceLine[] = []
  const pageStarts: number[] = []
  for (const page of pages) {
    pageStarts.push(source.length)
    const md = transcripts.get(page.number)
    if (md !== undefined) {
      for (const text of md.split('\n')) {
        source.push({ text, heading: /^#{1,3}\s+\S/.test(text), page: page.number, pageHeight: page.height })
      }
    } else {
      let previous: PdfLine | null = null
      for (const line of page.lines) {
        source.push({
          text: line.text,
          heading: false,
          size: line.size,
          font: line.font,
          bold: line.bold,
          x: line.x,
          endX: line.endX,
          y: line.y,
          page: page.number,
          pageHeight: page.height,
          gapBefore: previous ? Math.max(0, previous.y - line.y - previous.size) : 0
        })
        previous = line
      }
    }
    source.push({ text: '', heading: false, page: page.number, pageHeight: page.height })
  }
  const bodySize = bodyFontSize(source)
  const repeated = repeatedEdgeLines(pages)
  const outlineByPage = new Map<number, Set<string>>()
  for (const entry of outline) {
    const key = entry.title.replace(/\s+/g, ' ').trim().toLowerCase()
    if (!outlineByPage.has(entry.page)) outlineByPage.set(entry.page, new Set())
    outlineByPage.get(entry.page)!.add(key)
  }
  for (const line of source) {
    if (line.text && (/^#{1,3}\s+\S/.test(line.text) || /^abstract[.:]?(?:\s|$)/i.test(line.text))) {
      line.heading = true
      continue
    }
    line.heading = classifyHeading(line, { bodySize, outlineByPage, repeated })
  }
  const offsets: number[] = []
  let acc = 0
  for (const line of source) {
    offsets.push(acc)
    acc += line.text.length + 1
  }
  const total = Math.max(0, acc - 1)
  const pageRanges = pageStarts.map((lineIndex, i) => {
    const start = offsets[lineIndex] ?? total
    const next = pageStarts[i + 1]
    const end = next === undefined ? total : Math.max(start, (offsets[next] ?? total) - 1)
    return { page: pages[i]!.number, start, end }
  })
  return { lines: source, pageStarts, pageRanges }
}

const MAX_RENDER_SIDE = 8000
const MAX_RENDER_PIXELS = 40_000_000

/** R-ING-07: render pages to PNG at 2x. The size of each page is learned from a small preview first, so a huge page is rendered at a scale that fits and its full-size bitmap is never made. */
export async function renderPages(bytes: Uint8Array, numbers: number[], scale = 2, signal?: AbortSignal): Promise<Map<number, Buffer>> {
  const input = Buffer.from(bytes)
  // One reader per resolution, reused for every page that needs it.
  const readers = new Map<number, Promise<LiteParse>>()
  const shoot = async (n: number, factor: number) => {
    const dpi = Math.max(1, Math.floor(72 * factor))
    if (!readers.has(dpi)) readers.set(dpi, parser({ dpi }))
    return (await (await readers.get(dpi)!).screenshot(input, [n]))[0]
  }
  const out = new Map<number, Buffer>()
  for (const n of numbers) {
    signal?.throwIfAborted()
    const probe = await shoot(n, 0.5)
    signal?.throwIfAborted()
    if (!probe) continue
    const width = probe.width / 0.5
    const height = probe.height / 0.5
    const fit = Math.min(1, MAX_RENDER_SIDE / (Math.max(width, height) * scale), Math.sqrt(MAX_RENDER_PIXELS / (width * height * scale * scale)))
    const shot = await shoot(n, scale * fit)
    if (shot) out.set(n, shot.imageBuffer)
  }
  return out
}

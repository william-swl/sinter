import { createCanvas } from '@napi-rs/canvas'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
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
const PDF_ASSETS = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))

async function pdfjs() {
  return import('pdfjs-dist/legacy/build/pdf.mjs')
}

async function open(bytes: Uint8Array) {
  const lib = await pdfjs()
  const task = lib.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    wasmUrl: join(PDF_ASSETS, 'wasm') + sep,
    standardFontDataUrl: join(PDF_ASSETS, 'standard_fonts') + sep,
    verbosity: 0
  })
  return { doc: await task.promise, lib, close: () => task.destroy() }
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

const IMAGE_OP_NAMES = [
  'paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintSolidColorImageMask',
  'paintImageXObjectRepeat', 'paintInlineImageXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintImageMaskXObjectGroup'
] as const
const VECTOR_OP_NAMES = ['constructPath', 'fill', 'stroke', 'fillStroke', 'closePath', 'moveTo', 'lineTo', 'curveTo', 'rectangle'] as const

async function inspectOperators(
  page: { getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[][] }> },
  ops: Record<string, number>
): Promise<Pick<PdfPage, 'imageOps' | 'vectorOps' | 'invisibleTextOnly'>> {
  try {
    const { fnArray, argsArray } = await page.getOperatorList()
    const images = new Set(IMAGE_OP_NAMES.map((name) => ops[name]).filter((n): n is number => typeof n === 'number'))
    const vectors = new Set(VECTOR_OP_NAMES.map((name) => ops[name]).filter((n): n is number => typeof n === 'number'))
    let imageOps = 0
    let vectorOps = 0
    let textMode = 0
    let sawVisibleText = false
    let sawInvisibleText = false
    const savedModes: number[] = []
    for (const [i, fn] of fnArray.entries()) {
      if (images.has(fn)) imageOps++
      if (vectors.has(fn)) vectorOps++
      if (fn === ops.save || fn === ops.paintFormXObjectBegin) savedModes.push(textMode)
      if (fn === ops.restore || fn === ops.paintFormXObjectEnd) textMode = savedModes.pop() ?? 0
      if (fn === ops.setTextRenderingMode) textMode = Number(argsArray[i]?.[0])
      // Every operator that paints text counts: scanned pages put their invisible OCR layer in `TJ` as often as in `Tj`.
      if (fn === ops.showText || fn === ops.showSpacedText || fn === ops.nextLineShowText || fn === ops.nextLineSetSpacingShowText) {
        // The low two bits select fill, stroke, both or neither. Mode 7 adds only a clipping path.
        if ((textMode & 3) === 3) sawInvisibleText = true
        else sawVisibleText = true
      }
    }
    return { imageOps, vectorOps, invisibleTextOnly: sawInvisibleText && !sawVisibleText }
  } catch {
    return { imageOps: 0, vectorOps: 0, invisibleTextOnly: false }
  }
}

/** The font's own name (e.g. "Arial-BoldMT"); the text item only carries an internal id such as "g_d0_f1". */
function realFontName(page: { commonObjs: { has: (id: string) => boolean; get: (id: string) => unknown } }, id: string): string {
  try {
    if (id && page.commonObjs.has(id)) {
      const name = (page.commonObjs.get(id) as { name?: unknown } | null)?.name
      if (typeof name === 'string' && name) return name
    }
  } catch {
    // Not resolved yet: the id is all there is.
  }
  return id
}

async function readOutline(doc: { getOutline: () => Promise<unknown>; getDestination: (name: string) => Promise<unknown>; getPageIndex: (ref: unknown) => Promise<number> }): Promise<OutlineHeading[]> {
  const entries: OutlineHeading[] = []
  const walk = async (items: unknown): Promise<void> => {
    if (!Array.isArray(items)) return
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as { title?: unknown; dest?: unknown; children?: unknown }
      if (typeof item.title === 'string' && item.dest) {
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest
          if (Array.isArray(dest) && dest[0] !== undefined) {
            const index = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0])
            entries.push({ title: item.title, page: index + 1 })
          }
        } catch {
          // A broken outline destination must not fail ingestion.
        }
      }
      await walk(item.children)
    }
  }
  try {
    await walk(await doc.getOutline())
  } catch {
    // PDFs without a readable outline fall back to layout-based headings.
  }
  return entries
}

export async function extractPdf(bytes: Uint8Array): Promise<PdfDocument> {
  const { doc, lib, close } = await open(bytes)
  try {
    const pages: PdfPage[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: PdfItem[] = []
      for (const it of content.items) {
        if (!('str' in it)) continue
        const t = it.transform as number[]
        const font = realFontName(page, it.fontName ?? '')
        items.push({
          x: t[4]!,
          y: t[5]!,
          size: Math.hypot(t[2]!, t[3]!) || it.height,
          width: it.width,
          font,
          bold: /bold|black|heavy|semibold|demi/i.test(font),
          text: it.str
        })
      }
      const { lines, columns } = layoutPageItems(items, viewport.width)
      const ops = await inspectOperators(page, lib.OPS)
      pages.push({
        number: n,
        width: viewport.width,
        height: viewport.height,
        items,
        lines,
        chars: lines.reduce((s, l) => s + l.text.replace(/\s/g, '').length, 0),
        columns,
        ...ops
      })
    }
    return { pages, outline: await readOutline(doc as never) }
  } finally {
    await close()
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
    if (page.vectorOps >= 20 || (page.chars === 0 && page.vectorOps > 0 && page.imageOps === 0)) reasons.push('vectors')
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

/** R-ING-07: render pages to PNG at 2x (smaller when the page is very large). */
export async function renderPages(bytes: Uint8Array, numbers: number[], scale = 2): Promise<Map<number, Buffer>> {
  const { doc, close } = await open(bytes)
  const out = new Map<number, Buffer>()
  try {
    for (const n of numbers) {
      const page = await doc.getPage(n)
      // A huge page would ask for a canvas larger than memory: the scale is lowered until it fits.
      const base = page.getViewport({ scale: 1 })
      const fit = Math.min(scale, MAX_RENDER_SIDE / Math.max(base.width, base.height), Math.sqrt(MAX_RENDER_PIXELS / (base.width * base.height)))
      const viewport = page.getViewport({ scale: fit > 0 ? fit : scale })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      // @napi-rs/canvas implements the 2D context API pdf.js needs in Node.
      await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport }).promise
      out.set(n, canvas.toBuffer('image/png'))
    }
    return out
  } finally {
    await close()
  }
}

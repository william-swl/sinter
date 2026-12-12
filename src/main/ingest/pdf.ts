import { createCanvas } from '@napi-rs/canvas'
import { bodyFontSize, classifyHeading, repeatedEdgeLines, type OutlineHeading, type SourceLine } from './sections'

/** R-ING-04 .. R-ING-07 */

export interface PdfItem {
  x: number
  y: number
  size: number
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

async function pdfjs() {
  return import('pdfjs-dist/legacy/build/pdf.mjs')
}

async function open(bytes: Uint8Array) {
  const lib = await pdfjs()
  const task = lib.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, verbosity: 0 })
  return { doc: await task.promise, lib, close: () => task.destroy() }
}

function itemEnd(item: PdfItem): number {
  return item.x + Math.max(item.text.length * item.size * 0.45, item.size * 0.5)
}

/** Group items that share a baseline (±2 pt) in one column. */
function groupOneColumn(items: PdfItem[]): PdfLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: { y: number; size: number; font: string; bold: boolean; parts: { x: number; text: string }[] }[] = []
  for (const item of sorted) {
    if (!item.text.trim()) continue
    const last = rows[rows.length - 1]
    if (last && Math.abs(last.y - item.y) <= LINE_TOLERANCE_PT) {
      last.parts.push({ x: item.x, text: item.text })
      last.size = Math.max(last.size, item.size)
      last.bold ||= item.bold
    } else {
      rows.push({ y: item.y, size: item.size, font: item.font, bold: item.bold, parts: [{ x: item.x, text: item.text }] })
    }
  }
  return rows.map((row) => {
    const parts = row.parts.sort((a, b) => a.x - b.x)
    return {
      text: parts.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim(),
      size: row.size,
      x: parts[0]!.x,
      endX: Math.max(...parts.map((p) => p.x + Math.max(p.text.length * row.size * 0.45, row.size * 0.5))),
      y: row.y,
      font: row.font,
      bold: row.bold
    }
  })
}

/** R-ING-04: group text items into lines by baseline (±2 pt), keeping item order. */
export function groupLines(items: PdfItem[]): PdfLine[] {
  return groupOneColumn(items)
}

/** R-ING-04: split two-column pages at the widest x gap and read each column top-to-bottom. */
export function layoutPageItems(items: PdfItem[], width: number): { lines: PdfLine[]; columns: number } {
  const usable = items.filter((i) => i.text.trim())
  if (!usable.length) return { lines: [], columns: 0 }
  const sorted = [...usable].sort((a, b) => a.x - b.x)
  let split: number | null = null
  let widest = 0
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i]!.x - itemEnd(sorted[i - 1]!)
    if (gap > widest && gap >= width * 0.08) {
      widest = gap
      split = (itemEnd(sorted[i - 1]!) + sorted[i]!.x) / 2
    }
  }
  if (split !== null) {
    const left = usable.filter((i) => i.x < split!)
    const right = usable.filter((i) => i.x >= split!)
    const enough = Math.max(3, Math.ceil(usable.length * 0.2))
    const leftBands = new Set(left.map((i) => Math.round(i.y / 4)))
    const rightBands = new Set(right.map((i) => Math.round(i.y / 4)))
    const overlap = [...leftBands].filter((y) => rightBands.has(y)).length
    if (left.length >= enough && right.length >= enough && overlap >= Math.max(3, Math.min(leftBands.size, rightBands.size) * 0.5)) {
      return { lines: [...groupOneColumn(left), ...groupOneColumn(right)], columns: 2 }
    }
  }
  return { lines: groupOneColumn(usable), columns: 1 }
}

const IMAGE_OP_NAMES = ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintSolidColorImageMask'] as const
const VECTOR_OP_NAMES = ['constructPath', 'fill', 'stroke', 'fillStroke', 'closePath', 'moveTo', 'lineTo', 'curveTo', 'rectangle'] as const

async function opCounts(page: { getOperatorList: () => Promise<{ fnArray: number[] }> }, ops: Record<string, number>): Promise<{ imageOps: number; vectorOps: number }> {
  try {
    const { fnArray } = await page.getOperatorList()
    const images = new Set(IMAGE_OP_NAMES.map((name) => ops[name]).filter((n): n is number => typeof n === 'number'))
    const vectors = new Set(VECTOR_OP_NAMES.map((name) => ops[name]).filter((n): n is number => typeof n === 'number'))
    let imageOps = 0
    let vectorOps = 0
    for (const fn of fnArray) {
      if (images.has(fn)) imageOps++
      if (vectors.has(fn)) vectorOps++
    }
    return { imageOps, vectorOps }
  } catch {
    return { imageOps: 0, vectorOps: 0 }
  }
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
        const font = it.fontName ?? ''
        items.push({
          x: t[4]!,
          y: t[5]!,
          size: Math.hypot(t[2]!, t[3]!) || it.height,
          font,
          bold: /bold|black|heavy|semibold|demi/i.test(font),
          text: it.str
        })
      }
      const { lines, columns } = layoutPageItems(items, viewport.width)
      const ops = await opCounts(page as never, lib.OPS as unknown as Record<string, number>)
      pages.push({
        number: n,
        width: viewport.width,
        height: viewport.height,
        items,
        lines,
        chars: lines.reduce((s, l) => s + l.text.replace(/\s/g, '').length, 0),
        columns,
        imageOps: ops.imageOps,
        vectorOps: ops.vectorOps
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
  if (page.chars === 0) reasons.push('blank')
  else {
    if (page.chars < MIN_PAGE_CHARS) reasons.push('missing_text')
    if (disorder > MAX_DISORDER) reasons.push('disorder')
    if (garbled > MAX_GARBLED) reasons.push('garbled')
    if (math > MAX_GARBLED) reasons.push('math')
    if (page.columns > 1) reasons.push('columns')
    if (page.imageOps > 0) reasons.push('images')
    if (page.vectorOps >= 20) reasons.push('vectors')
  }
  const route: PageRoute = page.chars === 0 ? 'skip' : reasons.some((r) => r === 'missing_text' || r === 'disorder' || r === 'garbled') ? 'vision' : 'text'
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
    if (line.text && (/^#{1,3}\s+\S/.test(line.text) || /^abstract[.:]?\s/i.test(line.text))) {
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

/** R-ING-07: render pages to PNG at 2x. */
export async function renderPages(bytes: Uint8Array, numbers: number[], scale = 2): Promise<Map<number, Buffer>> {
  const { doc, close } = await open(bytes)
  const out = new Map<number, Buffer>()
  try {
    for (const n of numbers) {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale })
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

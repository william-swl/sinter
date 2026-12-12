import { createCanvas } from '@napi-rs/canvas'
import type { SourceLine } from './sections'

/** R-ING-04 .. R-ING-07 */

export interface PdfItem {
  x: number
  y: number
  size: number
  text: string
}

export interface PdfLine {
  text: string
  size: number
}

export interface PdfPage {
  number: number
  width: number
  items: PdfItem[]
  lines: PdfLine[]
  chars: number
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
  return { doc: await task.promise, close: () => task.destroy() }
}

/** R-ING-04: group text items into lines by baseline (±2 pt), keeping item order. */
export function groupLines(items: PdfItem[]): PdfLine[] {
  const lines: { y: number; parts: string[]; size: number }[] = []
  for (const item of items) {
    if (!item.text.trim()) continue
    const last = lines[lines.length - 1]
    if (last && Math.abs(last.y - item.y) <= LINE_TOLERANCE_PT) {
      last.parts.push(item.text)
      last.size = Math.max(last.size, item.size)
    } else {
      lines.push({ y: item.y, parts: [item.text], size: item.size })
    }
  }
  return lines.map((l) => ({ text: l.parts.join(' ').replace(/\s+/g, ' ').trim(), size: l.size }))
}

export async function extractPdf(bytes: Uint8Array): Promise<PdfPage[]> {
  const { doc, close } = await open(bytes)
  try {
    const pages: PdfPage[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const { width } = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: PdfItem[] = []
      for (const it of content.items) {
        if (!('str' in it)) continue
        const t = it.transform as number[]
        items.push({ x: t[4]!, y: t[5]!, size: Math.hypot(t[2]!, t[3]!) || it.height, text: it.str })
      }
      const lines = groupLines(items)
      pages.push({ number: n, width, items, lines, chars: lines.reduce((s, l) => s + l.text.replace(/\s/g, '').length, 0) })
    }
    return pages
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

const GARBLED = /[�-]|[\u{1D400}-\u{1D7FF}]/gu

/** R-ING-06: share of non-whitespace characters that are replacement, private-use or math-alphanumeric. */
export function garbledRate(pages: PdfPage[]): number {
  const text = pages.flatMap((p) => p.lines.map((l) => l.text)).join('').replace(/\s/g, '')
  if (!text.length) return 0
  return (text.match(GARBLED)?.length ?? 0) / [...text].length
}

export interface PdfAssessment {
  visionPages: number[]
  reason: 'none' | 'missing_text' | 'mostly_scanned' | 'disorder' | 'garbled'
  disorder: number
  garbled: number
}

/** R-ING-06: which pages need pdf_vision. */
export function assessPdf(pages: PdfPage[]): PdfAssessment {
  const disorder = disorderRate(pages)
  const garbled = garbledRate(pages)
  const all = pages.map((p) => p.number)
  const scanned = pages.filter((p) => p.chars < MIN_PAGE_CHARS).map((p) => p.number)
  if (pages.length && scanned.length / pages.length >= SCANNED_SHARE) return { visionPages: all, reason: 'mostly_scanned', disorder, garbled }
  if (disorder > MAX_DISORDER) return { visionPages: all, reason: 'disorder', disorder, garbled }
  if (garbled > MAX_GARBLED) return { visionPages: all, reason: 'garbled', disorder, garbled }
  return { visionPages: scanned, reason: scanned.length ? 'missing_text' : 'none', disorder, garbled }
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * R-ING-05 / R-ING-07: lines for the section splitter. Pages with a vision transcript use it (Markdown
 * headings count as headings); other pages use the text layer with the font-size heading rule.
 */
export function pdfLines(pages: PdfPage[], transcripts: Map<number, string> = new Map()): { lines: SourceLine[]; pageStarts: number[] } {
  const body = median(pages.flatMap((p) => (transcripts.has(p.number) ? [] : p.lines.map((l) => l.size))))
  const lines: SourceLine[] = []
  const pageStarts: number[] = []
  for (const page of pages) {
    pageStarts.push(lines.length)
    const md = transcripts.get(page.number)
    if (md !== undefined) {
      for (const text of md.split('\n')) lines.push({ text, heading: /^#{1,3}\s+\S/.test(text) })
    } else {
      for (const l of page.lines) {
        const heading = body > 0 && l.size >= body * HEADING_RATIO && l.text.length <= MAX_HEADING_LENGTH && /\p{L}/u.test(l.text)
        lines.push({ text: l.text, heading })
      }
    }
    lines.push({ text: '', heading: false })
  }
  return { lines, pageStarts }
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

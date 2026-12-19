/** R-ING-05: turn lines (with heading flags) into a document text plus section offsets. */

export interface Section {
  id: string
  title: string
  start: number
  end: number
  summary: string
}

export interface SourceLine {
  text: string
  heading: boolean
  /** PDF typography retained for heading classification. */
  size?: number
  font?: string
  bold?: boolean
  x?: number
  endX?: number
  y?: number
  page?: number
  pageHeight?: number
  gapBefore?: number
}

export interface OutlineHeading {
  title: string
  page: number
}

export const HEADING_MIN_RATIO = 1.12
export const HEADING_STRONG_RATIO = 1.35
export const MAX_HEADING_LENGTH = 120
const MATH_SYMBOLS = /[=+−×÷±≈≠≤≥∞∑∏∫√∂∇∈∉⊂⊃∪∩→←↔^_]|[α-ωΑ-Ω]/gu
const GREEK_OR_MATH_WORD = /\\[a-zA-Z]+|\$[^$]+\$/u
const BULLET = /^\s*(?:[•·▪◦‣–-]|\d+[.)])\s+/u
const NUMBERED_HEADING = /^\s*(?:chapter|section|part|appendix|第[一二三四五六七八九十\d]+[章节]|(?:\d+\.)*\d+)\b/iu

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** R-ING-05: a formula or list line is never a heading, even when its font is large. */
export function looksLikeFormula(text: string): boolean {
  const compact = text.replace(/\s+/g, '')
  if (!compact) return false
  if (GREEK_OR_MATH_WORD.test(text)) return true
  const symbols = (compact.match(MATH_SYMBOLS) ?? []).length
  const letters = (compact.match(/\p{L}/gu) ?? []).length
  if (symbols >= 2 && symbols / Math.max(letters, 1) >= 0.25) return true
  if (/[=]/u.test(compact)) {
    const words = text.trim().split(/\s+/)
    const prose = words.filter((w) => /^[\p{L}][\p{L}-]{2,}$/u.test(w)).length
    if (prose < 3) return true
  }
  return false
}

export interface HeadingContext {
  bodySize: number
  /** Lower-cased titles of the PDF outline, grouped by destination page. */
  outlineByPage?: Map<number, Set<string>>
  /** Lower-cased short lines repeated at the top/bottom of several pages. */
  repeated?: Set<string>
}

/** R-ING-05: combine size, weight, outline, numbering, spacing and formula/list exclusion. */
export function classifyHeading(line: SourceLine, ctx: HeadingContext): boolean {
  const text = line.text.trim()
  if (!text || text.length > MAX_HEADING_LENGTH || !/\p{L}/u.test(text)) return false
  if (looksLikeFormula(text)) return false
  if (line.size === undefined) return line.heading
  const normalized = normalize(text)
  if (ctx.repeated?.has(normalized)) return false
  if (line.page !== undefined && ctx.outlineByPage?.get(line.page)?.has(normalized)) return true
  const body = ctx.bodySize || line.size
  const ratio = line.size / body
  const numbered = NUMBERED_HEADING.test(text)
  if (BULLET.test(text) && !numbered) return false
  if (line.pageHeight && line.y !== undefined) {
    const fromTop = line.pageHeight - line.y
    const nearEdge = fromTop < line.pageHeight * 0.08 || line.y < line.pageHeight * 0.08
    if (nearEdge && ratio < 1.1) return false
  }
  if (ratio >= HEADING_STRONG_RATIO) return true
  if (line.bold && ratio >= HEADING_MIN_RATIO) return true
  if (line.bold && numbered && ratio >= 1.05) return true
  if (numbered && ratio >= 1.1) return true
  if (ratio >= HEADING_MIN_RATIO) return true
  return false
}

/** R-ING-05: median font size is not enough; use the size carrying the most characters as body text. */
export function bodyFontSize(lines: SourceLine[]): number {
  const chars = new Map<number, number>()
  for (const line of lines) {
    if (line.size === undefined || line.heading) continue
    const key = Math.round(line.size * 10) / 10
    chars.set(key, (chars.get(key) ?? 0) + line.text.replace(/\s/g, '').length)
  }
  let best = 0
  let bestChars = -1
  for (const [size, count] of chars) {
    if (count > bestChars) {
      best = size
      bestChars = count
    }
  }
  return best
}

/** R-ING-05: repeated short lines near page edges are running headers/footers, not headings. */
export function repeatedEdgeLines(pages: { lines: { text: string; y: number; size: number }[]; height: number }[]): Set<string> {
  const seen = new Map<string, Set<number>>()
  pages.forEach((page, index) => {
    for (const line of page.lines) {
      const text = normalize(line.text)
      if (!text || text.length > MAX_HEADING_LENGTH) continue
      const nearEdge = page.height - line.y < page.height * 0.08 || line.y < page.height * 0.08
      if (!nearEdge) continue
      if (!seen.has(text)) seen.set(text, new Set())
      seen.get(text)!.add(index)
    }
  })
  return new Set([...seen].filter(([, pages]) => pages.size >= 3).map(([text]) => text))
}

export interface SplitResult {
  text: string
  sections: Section[]
}

export const FRONT_MATTER = '(front matter)'

/** Split at heading lines; returns no sections when there is no heading at all. */
export function splitByHeadings(lines: SourceLine[]): SplitResult {
  const text = lines.map((l) => l.text).join('\n')
  if (!lines.some((l) => l.heading)) return { text, sections: [] }
  const sections: Section[] = []
  let offset = 0
  let current: { title: string; start: number } | null = null
  const close = (end: number) => {
    if (current) sections.push({ id: `s${sections.length + 1}`, title: current.title, start: current.start, end, summary: '' })
  }
  for (const line of lines) {
    if (line.heading) {
      close(Math.max(0, offset - 1))
      const title = line.text.replace(/^#{1,6}\s+/, '').trim()
      current = { title: /^abstract[.:]?(\s|$)/i.test(title) ? 'Abstract' : title, start: offset }
    } else if (!current && line.text.trim()) {
      current = { title: FRONT_MATTER, start: offset }
    }
    offset += line.text.length + 1
  }
  close(text.length)
  return { text, sections }
}

/** Markdown / plain text / converted web pages. */
export function markdownSections(markdown: string, title: string, maxLevel = 3): SplitResult {
  const heading = new RegExp(`^#{1,${maxLevel}}\\s+\\S`)
  // A `#` inside a fenced code block is a comment of the code, not a heading.
  let fence = ''
  const lines = markdown.split('\n').map((text) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !text.slice(text.indexOf(marker) + marker.length).trim()) fence = ''
      return { text, heading: false }
    }
    // An opening backtick fence may not have a backtick in its info text: ```code``` on one line is inline code.
    if (marker && !(marker[0] === '`' && text.slice(text.indexOf(marker) + marker.length).includes('`'))) {
      fence = marker
      return { text, heading: false }
    }
    return { text, heading: heading.test(text) }
  })
  const split = splitByHeadings(lines)
  if (split.sections.length) return split
  return { text: split.text, sections: [{ id: 's1', title, start: 0, end: split.text.length, summary: '' }] }
}

export function sectionText(doc: string, s: Section): string {
  return doc.slice(s.start, s.end)
}

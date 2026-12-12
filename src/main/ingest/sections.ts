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
      current = { title: line.text.replace(/^#{1,3}\s+/, '').trim(), start: offset }
    } else if (!current && line.text.trim()) {
      current = { title: FRONT_MATTER, start: offset }
    }
    offset += line.text.length + 1
  }
  close(text.length)
  return { text, sections }
}

/** Markdown / plain text / converted web pages. */
export function markdownSections(markdown: string, title: string): SplitResult {
  const lines = markdown.split('\n').map((text) => ({ text, heading: /^#{1,3}\s+\S/.test(text) }))
  const split = splitByHeadings(lines)
  if (split.sections.length) return split
  return { text: split.text, sections: [{ id: 's1', title, start: 0, end: split.text.length, summary: '' }] }
}

export function sectionText(doc: string, s: Section): string {
  return doc.slice(s.start, s.end)
}

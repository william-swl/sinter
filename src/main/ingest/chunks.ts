import type { RawChunk } from '../../shared/schema'
import { sha256 } from '../fs/internal-writes'
import { looksLikeFormula, type Section } from './sections'

/** R-ING-12: retrieval chunks never exceed this size. */
export const MAX_CHUNK_CHARS = 4000
/** Split long paragraphs at a whitespace boundary after this share of the budget. */
const SOFT_SPLIT = 0.6

export interface PageRange {
  page: number
  start: number
  end: number
}

function chunkKind(text: string): RawChunk['kind'] {
  if (/^\s*```/.test(text)) return 'code'
  if (text.split('\n').some((line) => (line.match(/\|/g) ?? []).length >= 2)) return 'table'
  if (looksLikeFormula(text)) return 'formula'
  return 'paragraph'
}

function pageAt(chunkStart: number, ranges: PageRange[]): number | null {
  let page: number | null = null
  for (const range of ranges) {
    if (range.start <= chunkStart) page = range.page
    else break
  }
  return page
}

function splitParagraphs(text: string, start: number, end: number): { start: number; end: number }[] {
  const body = text.slice(start, end)
  const ranges: { start: number; end: number }[] = []
  const breakAt = /\n[ \t]*\n/g
  let from = 0
  for (let match = breakAt.exec(body); match; match = breakAt.exec(body)) {
    ranges.push({ start: start + from, end: start + match.index })
    from = match.index + match[0].length
  }
  ranges.push({ start: start + from, end })
  return ranges
    .map((r) => {
      let s = r.start
      let e = r.end
      while (s < e && /\s/.test(text[s]!)) s++
      while (e > s && /\s/.test(text[e - 1]!)) e--
      return { start: s, end: e }
    })
    .filter((r) => r.end > r.start)
}

/** R-ING-12: paragraph chunks with contiguous offsets; over-long paragraphs are split without losing text. */
export function buildChunks(text: string, sections: Section[], pageRanges: PageRange[] = []): RawChunk[] {
  const chunks: RawChunk[] = []
  const pageCount = new Map<number, number>()
  const sectionCount = new Map<string, number>()
  for (const section of sections) {
    for (const paragraph of splitParagraphs(text, section.start, section.end)) {
      let start = paragraph.start
      while (start < paragraph.end) {
        let end = Math.min(paragraph.end, start + MAX_CHUNK_CHARS)
        if (end < paragraph.end) {
          const soft = Math.max(start + Math.floor(MAX_CHUNK_CHARS * SOFT_SPLIT), start + 1)
          for (let i = end; i > soft; i--) {
            if (/\s/.test(text[i]!)) {
              end = i
              break
            }
          }
        }
        let contentEnd = end
        while (contentEnd > start && /\s/.test(text[contentEnd - 1]!)) contentEnd--
        if (contentEnd > start) {
          const page = pageRanges.length ? pageAt(start, pageRanges) : null
          let id: string
          if (page !== null) {
            const n = (pageCount.get(page) ?? 0) + 1
            pageCount.set(page, n)
            id = `p${page}_chunk${n}`
          } else {
            const n = (sectionCount.get(section.id) ?? 0) + 1
            sectionCount.set(section.id, n)
            id = `${section.id}_chunk${n}`
          }
          chunks.push({
            id,
            section_id: section.id,
            page,
            start,
            end: contentEnd,
            kind: chunkKind(text.slice(start, contentEnd)),
            fingerprint: sha256(text.slice(start, contentEnd)).slice(0, 16)
          })
        }
        start = end
        while (start < paragraph.end && /\s/.test(text[start]!)) start++
      }
    }
  }
  return chunks
}

/** R-ING-12: a chunk as it appears in the source text. */
export function chunkText(text: string, chunk: Pick<RawChunk, 'start' | 'end'>): string {
  return text.slice(chunk.start, chunk.end)
}

/** R-ING-12: a stable readable anchor such as `[^raw/paper.pdf#p12_chunk3]`. */
export function chunkAnchor(source: string, chunk: Pick<RawChunk, 'id'>): string {
  return `[^${source}#${chunk.id}]`
}

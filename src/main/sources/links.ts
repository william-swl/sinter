import { splitFrontmatter } from '../fs/frontmatter'
import type { LinkCandidate, LinkPlace } from '../../shared/sources'
import { splitInlineCode } from '../../shared/inline-code'

const REFERENCE_HEADING = /^#{1,6}\s*(references?|sources?|bibliography|citations?|works cited|参考文献|参考资料|引用|来源)\s*:?\s*$/i
const FOOTNOTE_DEFINITION = /^\[\^([^\]]+)\]:\s*(.*)$/
const NUMBERED_ITEM = /^\s*(?:\[(\d+)\]|(\d+)[.)])\s+(.*)$/

/** R-SRC-04: one canonical spelling so the same page found twice is one candidate. */
export function normalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

/** Drop sentence punctuation and a closing bracket that has no opening one inside the address. */
function trimUrl(url: string): string {
  let out = url
  for (;;) {
    const last = out.at(-1)
    if (last && '.,;:!?'.includes(last)) out = out.slice(0, -1)
    else if ((last === ')' || last === ']') && count(out, last) > count(out, last === ')' ? '(' : '[')) out = out.slice(0, -1)
    else return out
  }
}
const count = (s: string, c: string) => s.split(c).length - 1

/** URLs in one line of Markdown: `[t](u)`, `<u>` and bare addresses. Never touches the network. */
function urlsIn(line: string): string[] {
  const found: string[] = []
  const markdown = /\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g
  const consumed: [number, number][] = []
  for (const m of line.matchAll(markdown)) {
    found.push(m[1]!)
    consumed.push([m.index!, m.index! + m[0].length])
  }
  for (const m of line.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    if (consumed.some(([a, b]) => m.index! >= a && m.index! < b)) continue
    found.push(trimUrl(m[0]))
  }
  return found
}

/**
 * R-SRC-04: every http(s) link in an imported report, with each place it appears.
 * Pure text work: nothing is requested, resolved or looked up.
 */
export function extractLinks(rawText: string): LinkCandidate[] {
  // The page's own address in its front matter is not one of the links it cites.
  const text = splitFrontmatter(rawText).body
  const byUrl = new Map<string, LinkCandidate>()
  const add = (raw: string, place: LinkPlace) => {
    const url = normalizeUrl(raw)
    if (!url) return
    const existing = byUrl.get(url)
    const entry = existing ?? { url, kind: new URL(url).pathname.toLowerCase().endsWith('.pdf') ? ('pdf' as const) : ('web' as const), places: [] }
    if (!entry.places.some((p) => p.type === place.type && p.index === place.index)) entry.places.push(place)
    if (!existing) byUrl.set(url, entry)
  }

  let inReferences = false
  let paragraph = 0
  let referenceNumber = 0
  let previousBlank = true
  let fence = ''
  for (const raw of text.split('\n')) {
    // Code is not prose: an address in a fenced block or between backticks is an example, not a reference.
    // CommonMark: a fence is indented at most three spaces, and the line that closes it has nothing after the marker.
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !raw.slice(raw.indexOf(marker) + marker.length).trim()) fence = ''
      continue
    }
    // ```text``` on one line is an inline span, not the start of a block that would swallow the rest.
    if (marker && !(marker[0] === '`' && raw.slice(raw.indexOf(marker) + marker.length).includes('`'))) {
      fence = marker
      continue
    }
    const line = splitInlineCode(raw).filter((_, i) => i % 2 === 0).join('')
    if (!line.trim()) {
      previousBlank = true
      continue
    }
    if (/^#{1,6}\s/.test(line)) {
      inReferences = REFERENCE_HEADING.test(line.trim())
      referenceNumber = 0
      previousBlank = true
      continue
    }
    const footnote = FOOTNOTE_DEFINITION.exec(line)
    if (footnote) {
      for (const u of urlsIn(footnote[2]!)) add(u, { type: 'footnote', index: footnote[1]! })
      previousBlank = true
      continue
    }
    if (inReferences) {
      const item = NUMBERED_ITEM.exec(line)
      const index = item ? (item[1] ?? item[2]!) : String(++referenceNumber)
      if (item) referenceNumber = Number(index)
      for (const u of urlsIn(line)) add(u, { type: 'reference', index })
      previousBlank = true
      continue
    }
    if (previousBlank) paragraph++
    previousBlank = false
    for (const u of urlsIn(line)) add(u, { type: 'paragraph', index: String(paragraph) })
  }
  return [...byUrl.values()]
}

import { posix } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { sha256 } from '../fs/internal-writes'
import type { PageRouteEntry, RawChunk } from '../../shared/schema'
import { openOoxml } from './ooxml'
import type { Section } from './sections'

const CHUNK_CHARS = 4000
const SOFT_SPLIT = 0.6

export interface PptxOptions {
  maxUncompressedBytes?: number
  /** R-ING-21: vision transcripts by slide number, added to the slide as a `Visual:` object. */
  visual?: ReadonlyMap<number, string>
  /** R-ING-21: slides whose visual content could not be read; they get a `no_render` risk. */
  notRendered?: readonly number[]
}
export interface PptxSlideInfo {
  number: number
  hidden: boolean
  risks: string[]
}
export interface PptxIndex {
  text: string
  sections: Section[]
  chunks: RawChunk[]
  page_routes: PageRouteEntry[]
  slides: PptxSlideInfo[]
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false
})

type XNode = Record<string, unknown>
const tagOf = (n: XNode): string => Object.keys(n).find((k) => k !== ':@') ?? ''
const kids = (n: XNode): XNode[] => {
  const v = n[tagOf(n)]
  return Array.isArray(v) ? (v as XNode[]) : []
}
const attr = (n: XNode, name: string): string | undefined => (n[':@'] as Record<string, string> | undefined)?.[`@_${name}`]
const child = (n: XNode, tag: string) => kids(n).find((k) => tagOf(k) === tag)
const childrenOf = (n: XNode, tag: string) => kids(n).filter((k) => tagOf(k) === tag)
function descendants(n: XNode, tag: string): XNode[] {
  return kids(n).flatMap((k) => (tagOf(k) === tag ? [k] : descendants(k, tag)))
}
function rawText(n: XNode): string {
  return kids(n).map((k) => (tagOf(k) === '#text' ? String(k['#text']) : rawText(k))).join('')
}

/** Paragraph text of an `a:txBody`-like node: runs and fields joined, `a:br` as a line break. */
function paragraphs(body: XNode): string[] {
  return childrenOf(body, 'a:p')
    .map((p) =>
      kids(p)
        .map((k) => {
          const t = tagOf(k)
          if (t === 'a:r' || t === 'a:fld') return kids(k).filter((x) => tagOf(x) === 'a:t').map(rawText).join('')
          if (t === 'a:br') return '\n'
          return ''
        })
        .join('')
        .trim()
    )
    .filter(Boolean)
}
const cell = (s: string) => s.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()
const mdTable = (rows: string[][]): string => {
  const width = Math.max(...rows.map((r) => r.length))
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`
  return [line(rows[0]!), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')
}

interface SlideObject {
  label: 'Title' | 'Text' | 'Table' | 'Chart' | 'Notes' | 'Visual'
  text: string
  kind: RawChunk['kind']
}
interface SlideContent {
  objects: SlideObject[]
  risks: Set<string>
}

/** R-ING-16: relationship targets are resolved against their source part and must stay inside `ppt/`. */
function resolveTarget(base: string, target: string): string {
  const path = target.startsWith('/') ? posix.normalize(target.slice(1)) : posix.normalize(posix.join(posix.dirname(base), target))
  if (!path.startsWith('ppt/')) throw new Error(`PPTX relationship target is outside ppt/: ${target}`)
  return path
}
async function readXml(zip: Awaited<ReturnType<typeof openOoxml>>, path: string): Promise<XNode[] | null> {
  const file = zip.file(path)
  return file ? (parser.parse(await file.async('string')) as XNode[]) : null
}
async function readRels(zip: Awaited<ReturnType<typeof openOoxml>>, part: string): Promise<Map<string, { type: string; target: string }>> {
  const doc = await readXml(zip, posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`))
  const out = new Map<string, { type: string; target: string }>()
  const root = doc?.find((n) => tagOf(n) === 'Relationships')
  for (const r of root ? childrenOf(root, 'Relationship') : []) out.set(attr(r, 'Id') ?? '', { type: attr(r, 'Type') ?? '', target: attr(r, 'Target') ?? '' })
  return out
}

/** R-ING-19: series names, categories and values come from the chart's own cached data, never from estimates. */
function chartObject(space: XNode): SlideObject | null {
  const root = descendants(space, 'c:chart')[0] ?? space
  const title = descendants(root, 'c:title')[0]
  const titleText = title ? descendants(title, 'a:t').map(rawText).join('').trim() : ''
  const plot = descendants(root, 'c:plotArea')[0]
  const group = plot ? kids(plot).find((k) => /^c:\w+Chart$/.test(tagOf(k))) : undefined
  if (!group) return null
  const kind = tagOf(group).slice(2, -5).replace(/3D$/, '')
  const points = (n: XNode | undefined) => {
    const cache = n ? descendants(n, 'c:strCache')[0] ?? descendants(n, 'c:numCache')[0] ?? descendants(n, 'c:multiLvlStrCache')[0] : undefined
    const count = cache ? Number(attr(child(cache, 'c:ptCount') ?? {}, 'val') ?? 0) : 0
    // A multi-level cache keeps its points inside `c:lvl`; the first level is the innermost label.
    const holder = cache && !childrenOf(cache, 'c:pt').length ? child(cache, 'c:lvl') : cache
    const pts = holder ? childrenOf(holder, 'c:pt').map((p) => ({ idx: Number(attr(p, 'idx')), v: rawText(child(p, 'c:v') ?? {}) })) : []
    return { count, pts }
  }
  const series = childrenOf(group, 'c:ser').map((s) => {
    const name = points(child(s, 'c:tx')).pts[0]?.v ?? 'Series'
    const cat = points(child(s, 'c:cat'))
    const val = points(child(s, 'c:val'))
    const status = !val.pts.length ? ' (no cached values)' : val.pts.length < val.count ? ' (incomplete cache)' : ''
    return { name: `${name}${status}`, cat, val }
  })
  if (!series.length) return null
  const categories = series.reduce((a, s) => (s.cat.pts.length > a.length ? s.cat.pts : a), [] as { idx: number; v: string }[])
  // The point count is only what the file claims: a damaged one must not make a table of millions of empty rows.
  const claimed = Math.max(categories.length, ...series.map((s) => s.val.count))
  const rows = Math.min(claimed, MAX_CHART_ROWS)
  const table: string[][] = [['Category', ...series.map((s) => cell(s.name))]]
  for (let i = 0; i < rows; i++) {
    table.push([cell(categories.find((c) => c.idx === i)?.v ?? String(i + 1)), ...series.map((s) => cell(s.val.pts.find((p) => p.idx === i)?.v ?? ''))])
  }
  const cut = claimed > rows ? `\n(only the first ${MAX_CHART_ROWS} of ${claimed} rows are shown)` : ''
  return { label: 'Chart', text: `${titleText || 'chart'} (${kind})\n${mdTable(table)}${cut}`, kind: 'table' }
}

const MAX_CHART_ROWS = 1000

async function readSlide(zip: Awaited<ReturnType<typeof openOoxml>>, path: string): Promise<{ content: SlideContent; hidden: boolean }> {
  const doc = await readXml(zip, path)
  const sld = doc?.find((n) => tagOf(n) === 'p:sld')
  if (!sld) throw new Error(`PPTX slide is missing or unreadable: ${path}`)
  const rels = await readRels(zip, path)
  const objects: SlideObject[] = []
  const risks = new Set<string>()
  const tree = descendants(sld, 'p:spTree')[0]
  const walk = async (nodes: XNode[]): Promise<void> => {
    for (const node of nodes) {
      switch (tagOf(node)) {
        case 'p:sp': {
          const ph = descendants(node, 'p:ph')[0]
          const type = ph ? attr(ph, 'type') : undefined
          if (type && ['sldNum', 'ftr', 'dt', 'hdr'].includes(type)) break
          const body = child(node, 'p:txBody')
          const text = body ? paragraphs(body).join('\n') : ''
          if (text) objects.push({ label: type === 'title' || type === 'ctrTitle' ? 'Title' : 'Text', text, kind: 'paragraph' })
          break
        }
        case 'p:graphicFrame': {
          const data = descendants(node, 'a:graphicData')[0]
          const uri = data ? attr(data, 'uri') ?? '' : ''
          if (uri.endsWith('/table')) {
            const rows = descendants(node, 'a:tr').map((tr) => childrenOf(tr, 'a:tc').map((tc) => cell(paragraphs(child(tc, 'a:txBody') ?? {}).join(' '))))
            if (rows.length && rows.some((r) => r.some(Boolean))) objects.push({ label: 'Table', text: mdTable(rows), kind: 'table' })
          } else if (uri.endsWith('/chart')) {
            const ref = descendants(node, 'c:chart')[0]
            const rel = ref ? rels.get(attr(ref, 'r:id') ?? '') : undefined
            const chart = rel ? await readXml(zip, resolveTarget(path, rel.target)) : null
            const space = chart?.find((n) => tagOf(n) === 'c:chartSpace')
            const obj = space ? chartObject(space) : null
            if (obj) objects.push(obj)
          } else if (uri.endsWith('/diagram')) risks.add('smartart')
          break
        }
        case 'p:grpSp':
          await walk(kids(node))
          break
        case 'p:cxnSp':
          risks.add('connectors')
          break
        case 'p:pic':
          risks.add('pictures')
          break
      }
    }
  }
  if (tree) await walk(kids(tree))
  const notesRel = [...rels.values()].find((r) => r.type.endsWith('/notesSlide'))
  if (notesRel) {
    const notes = (await readXml(zip, resolveTarget(path, notesRel.target)))?.find((n) => tagOf(n) === 'p:notes')
    const parts = (notes ? descendants(notes, 'p:sp') : [])
      .filter((sp) => attr(descendants(sp, 'p:ph')[0] ?? {}, 'type') === 'body')
      .flatMap((sp) => paragraphs(child(sp, 'p:txBody') ?? {}))
    if (parts.length) objects.push({ label: 'Notes', text: parts.join('\n'), kind: 'paragraph' })
  }
  return { content: { objects, risks }, hidden: attr(sld, 'show') === '0' }
}

/** R-ING-20: pieces of at most 4000 characters, cut at whitespace without losing text. */
function pieces(text: string): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > CHUNK_CHARS) {
    let cut = CHUNK_CHARS
    for (let i = CHUNK_CHARS; i > CHUNK_CHARS * SOFT_SPLIT; i--) {
      if (/\s/.test(rest[i]!)) {
        cut = i
        break
      }
    }
    out.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) out.push(rest)
  return out
}

/**
 * R-ING-19 / R-ING-20: native PPTX objects, one section per slide with text and one chunk per object.
 * Pictures, connectors and SmartArt are not interpreted here; they are recorded as per-slide risks (R-ING-21 may add a visual transcript).
 */
export async function pptxToIndex(bytes: Buffer, options: PptxOptions = {}): Promise<PptxIndex> {
  const zip = await openOoxml(bytes, { label: 'PPTX', mainPart: 'ppt/presentation.xml', ...(options.maxUncompressedBytes ? { maxUncompressedBytes: options.maxUncompressedBytes } : {}) })
  const presentation = (await readXml(zip, 'ppt/presentation.xml'))?.find((n) => tagOf(n) === 'p:presentation')
  const rels = await readRels(zip, 'ppt/presentation.xml')
  const slidePaths = (presentation ? descendants(presentation, 'p:sldId') : []).flatMap((s) => {
    const rel = rels.get(attr(s, 'r:id') ?? '')
    return rel ? [resolveTarget('ppt/presentation.xml', rel.target)] : []
  })

  let text = ''
  const sections: Section[] = []
  const chunks: RawChunk[] = []
  const page_routes: PageRouteEntry[] = []
  const slides: PptxSlideInfo[] = []
  for (const [index, path] of slidePaths.entries()) {
    const number = index + 1
    const { content, hidden } = await readSlide(zip, path)
    const risks = ['smartart', 'connectors', 'pictures'].filter((r) => content.risks.has(r))
    slides.push({ number, hidden, risks })
    const visual = options.visual?.get(number)
    if (visual) content.objects.push({ label: 'Visual', text: visual, kind: 'paragraph' })
    const reasons = [...risks, ...(options.notRendered?.includes(number) ? ['no_render'] : [])]
    if (reasons.length) page_routes.push({ page: number, route: visual ? 'vision' : 'text', reasons })
    if (!content.objects.length) continue
    const first = content.objects.find((o) => o.label === 'Title')?.text.split('\n')[0]
    const title = `Slide ${number}${first ? ` · ${first}` : ''}${hidden ? ' (hidden)' : ''}`
    const sectionId = `s${sections.length + 1}`
    if (text) text += '\n'
    const sectionStart = text.length
    text += `## ${title}\n\n`
    let n = 0
    for (const object of content.objects) {
      const labelled = object.label === 'Table' ? `Table:\n${object.text}` : `${object.label}: ${object.text}`
      for (const part of pieces(labelled)) {
        chunks.push({ id: `slide${number}_chunk${++n}`, section_id: sectionId, page: number, start: text.length, end: text.length + part.length, kind: object.kind, fingerprint: sha256(part).slice(0, 16) })
        text += `${part}\n\n`
      }
    }
    sections.push({ id: sectionId, title, start: sectionStart, end: text.length, summary: '' })
  }
  if (!sections.length) throw new Error('PPTX contains no native text')
  return { text, sections, chunks, page_routes, slides }
}

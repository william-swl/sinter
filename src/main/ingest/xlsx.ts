import { posix } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { format as formatNumber, isDateFormat } from 'numfmt'
import { sha256 } from '../fs/internal-writes'
import type { RawChunk } from '../../shared/schema'
import { openOoxml } from './ooxml'
import type { Section } from './sections'

/** R-ING-18: a sheet of at most this many rows (and within the chunk budget) is cited as one range. */
export const WHOLE_TABLE_ROWS = 50
/** R-ING-18: larger sheets are cut into row ranges of at most this many rows. */
export const CHUNK_ROWS = 20
const CHUNK_CHARS = 4000
const MAX_COLUMNS = 200
/** R-ING-16: sheets with more non-empty cells than this are refused. */
export const MAX_XLSX_CELLS = 2_000_000

export interface XlsxOptions {
  maxUncompressedBytes?: number
  maxCells?: number
}
export interface XlsxIndex {
  text: string
  sections: Section[]
  chunks: RawChunk[]
}

/** ECMA-376 built-in number formats that are not stored in styles.xml. */
const BUILTIN_FORMATS: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
  22: 'm/d/yyyy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@'
}
const SHARED = '\u0000shared'
const ARRAYS = new Set(['si', 'r', 'c', 'row', 'sheet', 'Relationship', 'mergeCell', 'xf', 'numFmt'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (name) => ARRAYS.has(name)
})

type Node = Record<string, unknown>
const asArray = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x])
/** Text of an XML element that may be a bare string or `{ '#text': … }`. */
function text(x: unknown): string {
  if (typeof x === 'string') return x
  if (Array.isArray(x)) return x.map(text).join('')
  if (x && typeof x === 'object') return text((x as Node)['#text'])
  return ''
}
const attr = (n: Node, name: string): string | undefined => (n[`@_${name}`] as string | undefined)

function columnIndex(letters: string): number {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
}
function columnLetters(index: number): string {
  let out = ''
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out
  return out
}
function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)
  return m ? { col: columnIndex(m[1]!), row: Number(m[2]) } : null
}

async function readXml(zip: Awaited<ReturnType<typeof openOoxml>>, path: string): Promise<Node | null> {
  const file = zip.file(path)
  if (!file) return null
  return parser.parse(await file.async('string')) as Node
}

interface SheetCell {
  display: string
  raw: string | null
  formula: string | null
  kind: 'value' | 'error' | 'no_cache' | 'empty'
}

/** At most this long: with the `_A1-XX1048576` range after it the chunk id stays within the 80 characters an id may have. */
const SLUG_MAX = 52
function sheetSlug(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '') || 'sheet'
}
const cellText = (s: string, limit: number) => {
  const flat = s.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/**
 * R-ING-17 / R-ING-18: native XLSX cells as Markdown tables, one section per non-empty sheet, with row-range chunks.
 * Formulas are never recalculated; cached results are shown beside the formula text.
 */
export async function xlsxToIndex(bytes: Buffer, options: XlsxOptions = {}): Promise<XlsxIndex> {
  const zip = await openOoxml(bytes, { label: 'XLSX', mainPart: 'xl/workbook.xml', ...(options.maxUncompressedBytes ? { maxUncompressedBytes: options.maxUncompressedBytes } : {}) })
  const maxCells = options.maxCells ?? MAX_XLSX_CELLS
  const workbook = ((await readXml(zip, 'xl/workbook.xml')) as Node).workbook as Node
  const date1904 = ['1', 'true'].includes(attr((workbook.workbookPr as Node | undefined) ?? {}, 'date1904') ?? '')
  const rels = new Map<string, string>()
  const relsDoc = await readXml(zip, 'xl/_rels/workbook.xml.rels')
  for (const r of asArray(((relsDoc?.Relationships as Node | undefined)?.Relationship as Node[] | undefined))) rels.set(attr(r, 'Id') ?? '', attr(r, 'Target') ?? '')

  const shared: string[] = []
  const sst = ((await readXml(zip, 'xl/sharedStrings.xml'))?.sst as Node | undefined)?.si as Node[] | undefined
  for (const si of asArray(sst)) shared.push(text(si.t) + asArray(si.r as Node[] | undefined).map((r) => text(r.t)).join(''))

  const customFormats = new Map<number, string>()
  const styles = (await readXml(zip, 'xl/styles.xml'))?.styleSheet as Node | undefined
  for (const f of asArray(((styles?.numFmts as Node | undefined)?.numFmt as Node[] | undefined))) customFormats.set(Number(attr(f, 'numFmtId')), attr(f, 'formatCode') ?? 'General')
  const cellFormats = asArray(((styles?.cellXfs as Node | undefined)?.xf as Node[] | undefined)).map((xf) => {
    const id = Number(attr(xf, 'numFmtId') ?? 0)
    return customFormats.get(id) ?? BUILTIN_FORMATS[id] ?? 'General'
  })
  const display = (value: string, style: number): string => {
    const code = cellFormats[style] ?? 'General'
    try {
      // numfmt only knows the 1900 system; the 1904 workbook epoch is 1462 days later.
      const serial = Number(value) + (date1904 && isDateFormat(code) ? 1462 : 0)
      return formatNumber(code, serial)
    } catch {
      return value
    }
  }

  let totalCells = 0
  const parts: string[] = []
  const sections: Section[] = []
  const chunks: RawChunk[] = []
  const usedSlugs = new Set<string>()
  let length = 0
  const push = (piece: string) => {
    parts.push(piece)
    length += piece.length
  }

  for (const sheetNode of asArray(((workbook.sheets as Node | undefined)?.sheet as Node[] | undefined))) {
    const name = attr(sheetNode, 'name') ?? 'Sheet'
    const target = rels.get(attr(sheetNode, 'r:id') ?? '')
    if (!target) continue
    const path = target.startsWith('/') ? posix.normalize(target.slice(1)) : posix.normalize(posix.join('xl', target))
    if (!path.startsWith('xl/')) throw new Error(`XLSX worksheet path is outside xl/: ${target}`)
    const doc = (await readXml(zip, path))?.worksheet as Node | undefined
    if (!doc) continue

    const grid = new Map<number, Map<number, SheetCell>>()
    let maxCol = 0
    let maxRow = 0
    let rowSeq = 0
    for (const row of asArray(((doc.sheetData as Node | undefined)?.row as Node[] | undefined))) {
      rowSeq = Number(attr(row, 'r') ?? rowSeq + 1)
      let colSeq = 0
      for (const c of asArray(row.c as Node[] | undefined)) {
        const ref = parseRef(attr(c, 'r') ?? '')
        const col = ref?.col ?? colSeq + 1
        colSeq = col
        const type = attr(c, 't') ?? 'n'
        const formulaNode = c.f
        const formulaText = text(formulaNode).trim()
        const formula = formulaText || (formulaNode !== undefined && attr(formulaNode as Node, 't') === 'shared' ? SHARED : formulaNode !== undefined ? '' : null)
        const rawV = c.v === undefined ? null : text(c.v)
        let cell: SheetCell | null
        if (type === 'inlineStr') {
          const is = c.is as Node | undefined
          const value = text(is?.t) + asArray(is?.r as Node[] | undefined).map((r) => text(r.t)).join('')
          cell = { display: value, raw: null, formula, kind: 'value' }
        } else if (rawV === null || (rawV === '' && type !== 'str')) {
          cell = formula !== null ? { display: '', raw: null, formula, kind: 'no_cache' } : null
        } else if (type === 's') {
          cell = { display: shared[Number(rawV)] ?? '', raw: null, formula, kind: 'value' }
        } else if (type === 'e') {
          cell = { display: rawV, raw: null, formula, kind: 'error' }
        } else if (type === 'b') {
          cell = { display: rawV === '1' ? 'TRUE' : 'FALSE', raw: null, formula, kind: 'value' }
        } else if (type === 'str' || type === 'd') {
          cell = { display: rawV, raw: null, formula, kind: 'value' }
        } else {
          const shown = display(rawV, Number(attr(c, 's') ?? 0))
          cell = { display: shown, raw: shown === rawV ? null : rawV, formula, kind: 'value' }
        }
        if (!cell) continue
        if (++totalCells > maxCells) throw new Error(`XLSX has more than ${maxCells} cells`)
        const r = ref?.row ?? rowSeq
        if (!grid.has(r)) grid.set(r, new Map())
        grid.get(r)!.set(col, cell)
        maxCol = Math.max(maxCol, col)
        maxRow = Math.max(maxRow, r)
      }
    }
    if (!grid.size) continue

    const merges = asArray(((doc.mergeCells as Node | undefined)?.mergeCell as Node[] | undefined)).map((m) => attr(m, 'ref') ?? '').filter(Boolean)
    for (const m of merges) {
      const [a, b] = m.split(':').map((p) => parseRef(p!))
      const end = b ?? a
      if (end) {
        maxCol = Math.max(maxCol, end.col)
        maxRow = Math.max(maxRow, end.row)
      }
    }
    const columns = Math.min(maxCol, MAX_COLUMNS)
    const limit = Math.min(500, Math.max(10, Math.floor(3000 / columns)))
    const renderCell = (cell: SheetCell | undefined): string => {
      if (!cell) return ''
      const shown = cellText(cell.display, limit)
      let out = cell.kind === 'error' ? `${shown} (error)` : shown
      if (cell.raw !== null) out += ` (raw ${cell.raw})`
      if (cell.formula) out += `${out ? ' ' : ''}${cell.formula === SHARED ? '{shared formula}' : `{=${cellText(cell.formula, limit)}}`}`
      if (cell.kind === 'no_cache') out += ' (no cached result)'
      return out
    }

    let slug = sheetSlug(name)
    // The number goes after a cut slug, so it still tells two long names apart.
    for (let i = 2; usedSlugs.has(slug); i++) slug = `${sheetSlug(name).slice(0, SLUG_MAX - String(i).length - 1)}-${i}`
    usedSlugs.add(slug)
    const sectionId = `s${sections.length + 1}`
    const lastLetters = columnLetters(columns)
    const header =
      `## ${name}\n\nDimensions: ${maxRow} rows × ${columns} columns (A1:${lastLetters}${maxRow})` +
      (merges.length ? `\nMerged ranges: ${merges.join(', ')}` : '') +
      (maxCol > MAX_COLUMNS ? `\nColumns beyond ${columnLetters(MAX_COLUMNS)} are not indexed.` : '') +
      `\n\n| # | ${Array.from({ length: columns }, (_, i) => columnLetters(i + 1)).join(' | ')} |\n| --- |${' --- |'.repeat(columns)}\n`
    if (length) push('\n')
    const sectionStart = length
    push(header)

    const rowLines: { n: number; start: number; end: number }[] = []
    for (const n of [...grid.keys()].sort((a, b) => a - b)) {
      const cells = grid.get(n)!
      const line = `| ${n} | ${Array.from({ length: columns }, (_, i) => renderCell(cells.get(i + 1))).join(' | ')} |`
      rowLines.push({ n, start: length, end: length + line.length })
      push(`${line}\n`)
    }
    sections.push({ id: sectionId, title: name, start: sectionStart, end: length, summary: '' })

    const addChunk = (from: number, to: number, start: number, end: number) => {
      chunks.push({
        id: `${slug}_A${from}-${lastLetters}${to}`,
        section_id: sectionId,
        page: null,
        start,
        end,
        kind: 'table',
        fingerprint: ''
      })
    }
    const first = rowLines[0]!
    const last = rowLines.at(-1)!
    const wholeStart = sectionStart + header.indexOf('| # |')
    if (rowLines.length <= WHOLE_TABLE_ROWS && last.end - wholeStart <= CHUNK_CHARS) {
      addChunk(first.n, last.n, wholeStart, last.end)
    } else {
      let group: typeof rowLines = []
      const flush = () => {
        if (group.length) addChunk(group[0]!.n, group.at(-1)!.n, group[0]!.start, group.at(-1)!.end)
        group = []
      }
      for (const r of rowLines) {
        if (group.length && (group.length >= CHUNK_ROWS || r.end - group[0]!.start > CHUNK_CHARS)) flush()
        group.push(r)
      }
      flush()
    }
  }
  if (!sections.length) throw new Error('XLSX contains no cell values')
  const fullText = parts.join('')
  for (const chunk of chunks) chunk.fingerprint = sha256(fullText.slice(chunk.start, chunk.end)).slice(0, 16)
  return { text: fullText, sections, chunks }
}

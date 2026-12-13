/**
 * Minimal PDF writer for deterministic test fixtures (Helvetica text at given positions).
 */
export interface PdfText {
  x: number
  y: number
  size: number
  text: string
  hidden?: boolean
}

export interface PdfOutlineEntry {
  title: string
  /** 1-based page number. */
  page: number
}

const W = 612
const H = 792
const pageStreams = {
  blank: '',
  raster: 'q 468 0 0 648 72 72 cm\nBI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID\n004488FF>\nEI\nQ',
  fax: [
    'q 468 0 0 648 72 72 cm',
    'BI /W 8 /H 8 /BPC 1 /CS /G /F [/AHx /CCF] /DP [null << /K -1 /Columns 8 /Rows 8 >>] ID',
    'CBBFFC70010010>', // Group 4 encoding of an 8×8 bitmap with a black center square.
    'EI',
    'Q'
  ].join('\n')
}

function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

export function makePdf(
  pages: (PdfText[] | keyof typeof pageStreams | { image: 'fax' | 'raster'; text: PdfText[] })[],
  outline: PdfOutlineEntry[] = []
): Uint8Array {
  const objects: string[] = []
  const add = (body: string) => objects.push(body) // object number = index + 1
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('') // pages, filled below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids: number[] = []
  const pageObjects: number[] = []
  for (const items of pages) {
    let content: string
    if (typeof items === 'string') content = pageStreams[items]
    else {
      const text = Array.isArray(items) ? items : items.text
      const drawing = Array.isArray(items) ? '' : pageStreams[items.image]
      const lines = text.map((t) => `q BT /F1 ${t.size} Tf ${t.hidden ? '3 Tr ' : ''}${t.x} ${t.y} Td (${esc(t.text)}) Tj ET Q`)
      content = [drawing, ...lines].filter(Boolean).join('\n') || '0.5 g 72 72 468 648 re f'
    }
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    const contentId = objects.length
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`)
    kids.push(objects.length)
    pageObjects.push(objects.length)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`

  if (outline.length) {
    const rootIndex = objects.length
    const rootId = rootIndex + 1
    add('')
    const itemIds = outline.map((_, i) => objects.length + 1 + i)
    outline.forEach((entry, i) => {
      const page = pageObjects[Math.min(Math.max(entry.page, 1), pageObjects.length) - 1]
      const prev = i > 0 ? ` /Prev ${itemIds[i - 1]} 0 R` : ''
      const next = i < itemIds.length - 1 ? ` /Next ${itemIds[i + 1]} 0 R` : ''
      add(`<< /Title (${esc(entry.title)}) /Parent ${rootId} 0 R${prev}${next} /Dest [${page} 0 R /XYZ 0 ${H} 0] >>`)
    })
    objects[rootIndex] = `<< /Type /Outlines /First ${itemIds[0]} 0 R /Last ${itemIds.at(-1)} 0 R /Count ${outline.length} >>`
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${rootId} 0 R /PageMode /UseOutlines >>`
  }

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

const LOREM = 'Bispecific antibodies bridge tumour antigens and T cells to redirect cytotoxicity'

/** A readable page: one heading and enough body lines to pass the text-layer threshold. */
export function textPage(heading: string, lines = 8, top = 720): PdfText[] {
  return [
    { x: 72, y: top, size: 18, text: heading },
    ...Array.from({ length: lines }, (_, i) => ({ x: 72, y: top - 30 - i * 14, size: 10, text: `${LOREM} line ${i + 1}.` }))
  ]
}

/** Two clean columns: left column top to bottom, then the right column. */
export function twoColumnPage(): PdfText[] {
  const col = (x: number) => Array.from({ length: 10 }, (_, i) => ({ x, y: 720 - i * 14, size: 10, text: `${LOREM.slice(0, 40)} ${x}-${i}` }))
  return [...col(72), ...col(330)]
}

/** Lines emitted bottom-to-top within one column: a broken reading order. */
export function scrambledPage(): PdfText[] {
  return Array.from({ length: 12 }, (_, i) => ({ x: 72, y: 200 + (i % 2 === 0 ? i * 30 : 0) + (i % 3) * 40, size: 10, text: `${LOREM} fragment ${i}` }))
}

/** A formula line rendered larger than body text, for heading false-positive tests. */
export function formulaPage(): PdfText[] {
  return [
    ...textPage('Introduction', 6),
    { x: 72, y: 500, size: 22, text: 'E = m c^2 + \u2211 n_i' }
  ]
}

/** A page whose body is set in a different font size, with a bold-looking small heading. */
export function typographicPage(): PdfText[] {
  return [
    { x: 72, y: 740, size: 11, text: '1. Results' },
    ...Array.from({ length: 12 }, (_, i) => ({ x: 72, y: 710 - i * 14, size: 10, text: `${LOREM} body ${i}` }))
  ]
}

import JSZip from 'jszip'

export interface XlsxCell {
  /** Stored value. Strings go through the shared string table. Omit for a formula without a cached result. */
  v?: string | number | boolean
  /** Formula text without the leading "=". */
  f?: string
  /** Error literal such as `#DIV/0!`. */
  e?: string
  /** Style index: 0 general, 1 `0.0%`, 2 `yyyy-mm-dd`, 3 `#,##0.00`. */
  s?: number
}
export interface XlsxSheet {
  name: string
  /** Cells by A1 reference. */
  cells: Record<string, XlsxCell>
  merges?: string[]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function colIndex(letters: string): number {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
}

/** A minimal valid .xlsx built in memory. */
export async function makeXlsx(sheets: XlsxSheet[], options: { date1904?: boolean } = {}): Promise<Buffer> {
  const strings: string[] = []
  const shared = (text: string) => {
    let i = strings.indexOf(text)
    if (i < 0) i = strings.push(text) - 1
    return i
  }
  const sheetXml = (sheet: XlsxSheet) => {
    const byRow = new Map<number, [string, XlsxCell][]>()
    for (const [ref, cell] of Object.entries(sheet.cells)) {
      const row = Number(/\d+/.exec(ref)![0])
      byRow.set(row, [...(byRow.get(row) ?? []), [ref, cell]])
    }
    const rows = [...byRow.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, cells]) => {
        const body = cells
          .sort((a, b) => colIndex(/[A-Z]+/.exec(a[0])![0]) - colIndex(/[A-Z]+/.exec(b[0])![0]))
          .map(([ref, c]) => {
            const style = c.s ? ` s="${c.s}"` : ''
            const f = c.f !== undefined ? `<f>${esc(c.f)}</f>` : ''
            if (c.e !== undefined) return `<c r="${ref}"${style} t="e">${f}<v>${esc(c.e)}</v></c>`
            if (c.v === undefined) return `<c r="${ref}"${style}>${f}</c>`
            if (typeof c.v === 'string') return c.f !== undefined ? `<c r="${ref}"${style} t="str">${f}<v>${esc(c.v)}</v></c>` : `<c r="${ref}"${style} t="s"><v>${shared(c.v)}</v></c>`
            if (typeof c.v === 'boolean') return `<c r="${ref}"${style} t="b">${f}<v>${c.v ? 1 : 0}</v></c>`
            return `<c r="${ref}"${style}>${f}<v>${c.v}</v></c>`
          })
          .join('')
        return `<row r="${n}">${body}</row>`
      })
      .join('')
    const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''
    return `<?xml version="1.0" encoding="UTF-8"?><worksheet ${NS}><sheetData>${rows}</sheetData>${merges}</worksheet>`
  }
  const zip = new JSZip()
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)))
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`
  )
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?><workbook ${NS} xmlns:r="${REL}"><workbookPr${options.date1904 ? ' date1904="1"' : ''}/><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rIdY" Type="${REL}/styles" Target="styles.xml"/></Relationships>`
  )
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8"?><sst ${NS} count="${strings.length}" uniqueCount="${strings.length}">${strings.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`)
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet ${NS}><numFmts count="2"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="4"/></cellXfs></styleSheet>`
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

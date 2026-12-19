import mammoth from 'mammoth'
import TurndownService from 'turndown'
import { openOoxml } from './ooxml'

export interface DocxOptions {
  maxUncompressedBytes?: number
}

function turndownForDocx(): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  // The "↑" back-links mammoth adds to each footnote carry no content.
  td.addRule('footnoteBacklink', { filter: (n) => n.nodeName === 'A' && (n.getAttribute('href') ?? '').startsWith('#footnote-ref'), replacement: () => '' })
  td.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => {
      // Only this table's own rows and cells: a table inside a cell is part of that cell's text, not more rows.
      const own = Array.from((node as Element).querySelectorAll('tr')).filter((tr) => tr.closest('table') === node)
      const rows = own.map((tr) =>
        Array.from(tr.querySelectorAll('th,td')).filter((c) => c.closest('tr') === tr).map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'))
      )
      if (!rows.length) return ''
      const width = Math.max(...rows.map((r) => r.length))
      const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`
      return `\n\n${[line(rows[0]!), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')}\n\n`
    }
  })
  return td
}

/** R-ING-15: native DOCX text as Markdown. Images are dropped, not decoded; no macro or external relationship is touched. */
export async function docxToMarkdown(bytes: Buffer, fallbackTitle: string, options: DocxOptions = {}): Promise<{ title: string; markdown: string }> {
  await openOoxml(bytes, { label: 'DOCX', mainPart: 'word/document.xml', ...(options.maxUncompressedBytes ? { maxUncompressedBytes: options.maxUncompressedBytes } : {}) })
  const { value: html } = await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  const markdown = turndownForDocx().turndown(html).trim()
  const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() || fallbackTitle
  return { title, markdown }
}

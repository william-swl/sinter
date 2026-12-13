import type { Readable } from 'node:stream'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import TurndownService from 'turndown'

/** R-ING-16: a DOCX may not expand to more than this many bytes when unpacked. */
export const MAX_DOCX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024

export interface DocxOptions {
  maxUncompressedBytes?: number
}

/** R-ING-16: stream every entry and stop as soon as the real (not the declared) size passes the limit. */
async function countUncompressed(zip: JSZip, limit: number): Promise<void> {
  let total = 0
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue
    await new Promise<void>((resolve, reject) => {
      const stream = entry.nodeStream('nodebuffer') as unknown as Readable
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > limit) {
          stream.destroy()
          reject(new Error('DOCX is too large when unpacked'))
        }
      })
      stream.on('end', resolve)
      stream.on('error', reject)
    })
  }
}

/** R-ING-16: structural checks before any content is interpreted. */
async function openPackage(bytes: Buffer, limit: number): Promise<void> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new Error('not a valid DOCX package (encrypted or damaged files are not supported)')
  }
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) throw new Error(`DOCX contains an unsafe path: ${name}`)
  }
  if (!zip.file('word/document.xml')) throw new Error('not a valid DOCX package: word/document.xml is missing')
  await countUncompressed(zip, limit)
}

function turndownForDocx(): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  // The "↑" back-links mammoth adds to each footnote carry no content.
  td.addRule('footnoteBacklink', { filter: (n) => n.nodeName === 'A' && (n.getAttribute('href') ?? '').startsWith('#footnote-ref'), replacement: () => '' })
  td.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => {
      const rows = Array.from((node as Element).querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th,td')).map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'))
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
  await openPackage(bytes, options.maxUncompressedBytes ?? MAX_DOCX_UNCOMPRESSED_BYTES)
  const { value: html } = await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  const markdown = turndownForDocx().turndown(html).trim()
  const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() || fallbackTitle
  return { title, markdown }
}

import { documentExtension } from '../ingest/detect'
import { htmlToMarkdown } from '../ingest/html'
import { extractPdf, pdfLines } from '../ingest/pdf'
import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
export async function pageContent(guest: WebContents) {
  const url = guest.getURL(),
    title = guest.getTitle()
  const id = randomUUID()
  const { selected, html } = await new Promise<{ selected: string; html: string }>((resolve, reject) => {
    const done = (event: Electron.IpcMainEvent, key: string, selected: string, html: string) => {
      if (key !== id || event.senderFrame !== guest.mainFrame) return
      clearTimeout(timer)
      guest.ipc.off('guest:content', done)
      resolve({ selected, html })
    }
    const timer = setTimeout(() => {
      guest.ipc.off('guest:content', done)
      reject(new Error('No document'))
    }, 2500)
    guest.ipc.on('guest:content', done)
    guest.send('guest:read', id)
  })
  if (guest.getURL() !== url) throw new Error('Page changed')
  return { url, title, selected, markdown_content: htmlToMarkdown(html, title).markdown, extracted_at: new Date().toISOString() }
}
export async function fetchDocument(guest: WebContents, url: string) {
  const response = await guest.session.fetch(url, { cache: 'force-cache' })
  if (!response.ok) throw new Error('Read failed')
  const bytes = Buffer.from(await response.arrayBuffer())
  return { bytes, extension: await documentExtension(bytes) }
}
export async function pdfText(bytes: Buffer) {
  const document = await extractPdf(new Uint8Array(bytes))
  return pdfLines(document.pages, undefined, document.outline)
    .lines.map((l) => l.text)
    .join('\n')
}

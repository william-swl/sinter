import { documentExtension } from '../ingest/detect'
import { htmlToMarkdown } from '../ingest/html'
import { MAX_BYTES } from '../sources/fetcher'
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
    }, PAGE_CONTENT_TIMEOUT_MS)
    guest.ipc.on('guest:content', done)
    // The page may be gone by now; sending to it throws, and the listener and timer must not be left behind.
    try {
      if (guest.isDestroyed()) throw new Error('No document')
      guest.send('guest:read', id)
    } catch (e) {
      clearTimeout(timer)
      guest.ipc.off('guest:content', done)
      reject(e)
    }
  })
  if (guest.getURL() !== url) throw new Error('Page changed')
  return { url, title, selected, markdown_content: htmlToMarkdown(html, title).markdown, extracted_at: new Date().toISOString() }
}
export const DOCUMENT_TIMEOUT_MS = 30_000
/** Script-heavy pages need longer than a quiet one to answer the content request. */
export const PAGE_CONTENT_TIMEOUT_MS = 8000

/** R-BRW-02: a document is read as a stream and abandoned as soon as it exceeds the size limit. */
export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Document too large')
  }
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error('Document too large')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

const MAX_REDIRECTS = 5

/** `follow` is asked about every address before it is fetched, the first and each redirect, so a public link cannot lead into the local network. */
export async function fetchDocument(guest: WebContents, url: string, maxBytes = MAX_BYTES, follow?: (url: string) => Promise<boolean>) {
  const signal = AbortSignal.timeout(DOCUMENT_TIMEOUT_MS)
  let response = await guest.session.fetch(url, { signal, ...(follow ? { redirect: 'manual' as const } : {}) })
  for (let hop = 0; follow && response.status >= 300 && response.status < 400; hop++) {
    await response.body?.cancel().catch(() => {})
    const location = response.headers.get('location')
    let next: string | null
    try {
      next = location ? new URL(location, url).href : null
    } catch {
      next = null
    }
    if (!next || hop >= MAX_REDIRECTS || !(await follow(next))) throw new Error('Read failed')
    url = next
    response = await guest.session.fetch(url, { signal, redirect: 'manual' })
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Read failed')
  }
  const bytes = await readLimited(response, maxBytes)
  return { bytes, extension: await documentExtension(bytes), contentType: response.headers.get('content-type'), url }
}
export async function pdfText(bytes: Buffer) {
  const document = await extractPdf(new Uint8Array(bytes))
  return pdfLines(document.pages, undefined, document.outline)
    .lines.map((l) => l.text)
    .join('\n')
}

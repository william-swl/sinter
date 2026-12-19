import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'
import { stringify } from 'yaml'

/** R-ING-03: readable article text from an HTML page, as Markdown. */
export function htmlToMarkdown(html: string, fallbackTitle: string): { title: string; markdown: string } {
  const { document } = parseHTML(html)
  const pageTitle = document.querySelector('title')?.textContent?.trim() ?? ''
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  let article: { title?: string | null; content?: string | null } | null
  try {
    article = new Readability(document as unknown as Document).parse()
  } catch {
    article = null
  }
  if (article?.content) {
    return { title: article.title?.trim() || pageTitle || fallbackTitle, markdown: turndown.turndown(article.content).trim() }
  }
  // Without an article, take the visible text only: never the source of scripts and styles.
  for (const node of document.querySelectorAll('script, style, noscript, template')) node.remove()
  const body = document.querySelector('body')?.textContent ?? ''
  return { title: pageTitle || fallbackTitle, markdown: body.replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() }
}

/** Decode page bytes with the charset the server or the page declares (UTF-8 when none, or one we do not know). */
/** Plain text from a file: a byte-order mark decides UTF-8 / UTF-16, anything else is read as UTF-8. */
export function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

export function decodeHtml(bytes: Buffer, contentType?: string | null): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return decodeText(bytes)
  const label = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.toString('latin1', 0, 16384))?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(label).decode(bytes)
  } catch {
    return bytes.toString('utf-8')
  }
}

export interface Provenance {
  source_url: string
  title: string
  retrieved_at: string
}

/** R-ING-23: a captured page starts with where it came from, so the Markdown alone still says what it is. */
export function withProvenance(markdown: string, meta: Provenance): string {
  return `---\n${stringify(meta)}---\n\n${markdown.trim()}\n`
}

/** R-ING-23: a fetched or captured HTML page as the Markdown stored in raw/. */
export function webPageToRaw(html: string, page: { url: string; fallbackTitle: string; retrievedAt: string }): { title: string; markdown: string } {
  const { title, markdown } = htmlToMarkdown(html, page.fallbackTitle)
  return { title, markdown: withProvenance(markdown, { source_url: page.url, title, retrieved_at: page.retrievedAt }) }
}

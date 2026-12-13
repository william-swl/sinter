import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'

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

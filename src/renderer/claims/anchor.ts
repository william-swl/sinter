import type { TFunction } from 'i18next'
import { parseAnchor } from './ClaimDraftDialog'

/** An anchor such as `[^raw/paper.pdf#p3_chunk2]` as a person reads it: the document and the page or slide. */
export function anchorLabel(t: TFunction, anchor: string): string {
  const a = parseAnchor(anchor)
  if (!a) return anchor
  const name = a.source.split('/').pop() ?? a.source
  const page = /^p(\d+)_/.exec(a.chunkId)?.[1]
  const slide = /^slide(\d+)_/.exec(a.chunkId)?.[1]
  if (page) return `${name} · ${t('chat.pageN', { n: Number(page) })}`
  if (slide) return `${name} · ${t('source.slide', { n: Number(slide) })}`
  return name
}

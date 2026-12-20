import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { CITATION_ANCHOR as ANCHOR } from '../../shared/citations'
import type { Citation, SourceOutline, SourcePassage } from '../../shared/workspace'
import { sha256 } from '../fs/internal-writes'
import { listMetas, readCacheText } from './cache'
import { chunkAnchor } from './chunks'

export interface ParsedAnchor {
  raw: string
  source: string
  chunkId: string
}

export function parseCitations(text: string): ParsedAnchor[] {
  const out: ParsedAnchor[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(ANCHOR)) {
    const raw = match[0]!
    const source = match[1]!.trim()
    const chunkId = match[2]!.trim()
    if (!source || !chunkId || seen.has(raw)) continue
    seen.add(raw)
    out.push({ raw, source, chunkId })
  }
  return out
}

/**
 * R-ING-14: resolve anchors against the current cache and source bytes. A changed cache text,
 * missing chunk or changed source is reported as stale instead of silently pointing at new text.
 */
export async function resolveCitations(root: string, text: string, shared: { metas?: Awaited<ReturnType<typeof listMetas>>; texts?: Map<string, string> } = {}): Promise<Citation[]> {
  const anchors = parseCitations(text)
  if (!anchors.length) return []
  const metas = shared.metas ?? (await listMetas(root))
  // One read per source however many anchors point into it.
  const texts = shared.texts ?? new Map<string, string>()
  const sourceHashes = new Map<string, string | null>()
  const out: Citation[] = []
  for (const anchor of anchors) {
    const meta = metas.find((m) => m.source === anchor.source || m.aliases.includes(anchor.source))
    if (!meta) {
      out.push({ ...anchor, page: null, status: 'source_missing' })
      continue
    }
    const chunk = meta.chunks.find((c) => c.id === anchor.chunkId)
    if (!chunk) {
      out.push({ ...anchor, page: null, status: 'chunk_missing' })
      continue
    }
    let cacheText: string
    try {
      const cached = texts.get(meta.id)
      cacheText = cached ?? (await readCacheText(root, meta.id))
      texts.set(meta.id, cacheText)
    } catch {
      out.push({ ...anchor, page: chunk.page, status: 'chunk_missing' })
      continue
    }
    const current = sha256(cacheText.slice(chunk.start, chunk.end)).slice(0, 16)
    if (current !== chunk.fingerprint) {
      out.push({ ...anchor, page: chunk.page, status: 'fingerprint_changed' })
      continue
    }
    // The copy the anchor names is the one checked: an alias and its original may differ on disk, and neither hides the other's state.
    if (!sourceHashes.has(anchor.source)) {
      sourceHashes.set(
        anchor.source,
        await readFile(join(root, anchor.source))
          .then((bytes) => sha256(bytes))
          .catch(() => null)
      )
    }
    const sourceHash = sourceHashes.get(anchor.source)
    if (sourceHash === null) {
      out.push({ ...anchor, page: chunk.page, status: 'source_missing' })
      continue
    }
    if (sourceHash !== meta.sha256) {
      out.push({ ...anchor, page: chunk.page, status: 'source_changed' })
      continue
    }
    out.push({ ...anchor, page: chunk.page, status: 'valid' })
  }
  return out
}

/** R-ING-15 / R-ING-17: risks that come from the file format rather than from a page route. */
function formatRisk(mode: string, chunkText: string): string[] {
  if (mode === 'docx') return ['no_pages', 'images_skipped']
  if (mode === 'xlsx') return [...(chunkText.includes('{=') ? ['formula_cache'] : []), 'charts_skipped']
  return []
}

/** R-ING-14: read-only passage for the side-by-side source view; never reads an arbitrary model-supplied path. */
/** R-ING-26: sections and chunks of an ingested file in reading order, or null when it is not ingested. */
export async function readSourceOutline(root: string, source: string): Promise<SourceOutline | null> {
  const meta = (await listMetas(root)).find((m) => m.source === source || m.aliases.includes(source))
  if (!meta) return null
  return {
    source: meta.source,
    title: meta.title,
    sections: meta.sections.map((s) => ({ id: s.id, title: s.title })),
    chunks: meta.chunks.map((c) => ({ id: c.id, sectionId: c.section_id, page: c.page }))
  }
}

export async function readSourcePassage(root: string, source: string, chunkId: string): Promise<SourcePassage> {
  const metas = await listMetas(root)
  const texts = new Map<string, string>()
  const resolution = (await resolveCitations(root, `[^${source}#${chunkId}]`, { metas, texts }))[0]
  const meta = metas.find((m) => m.source === source || m.aliases.includes(source))
  if (!meta) {
    return {
      source,
      chunkId,
      page: null,
      range: null,
      title: basename(source),
      sectionTitle: '',
      anchor: `[^${source}#${chunkId}]`,
      fingerprint: '',
      status: 'source_missing',
      text: '',
      before: '',
      after: '',
      extraction: 'text',
      risk: [],
      render: null
    }
  }
  const chunk = meta.chunks.find((c) => c.id === chunkId)
  const section = chunk ? meta.sections.find((s) => s.id === chunk.section_id) : undefined
  let text = ''
  try {
    text = texts.get(meta.id) ?? (await readCacheText(root, meta.id))
  } catch {
    // A missing text.md is reported as chunk_missing below.
  }
  const pageRoute = chunk?.page != null ? meta.page_routes.find((r) => r.page === chunk.page) : undefined
  const extraction = meta.mode === 'pptx' ? 'pptx' : pageRoute && pageRoute.route !== 'skip' ? pageRoute.route : meta.mode
  return {
    source,
    chunkId,
    page: chunk?.page ?? null,
    range: meta.mode === 'xlsx' ? (/_([A-Z]+\d+-[A-Z]+\d+)$/.exec(chunkId)?.[1]?.replace('-', ':') ?? null) : null,
    title: meta.title,
    sectionTitle: section?.title ?? '',
    anchor: chunkAnchor(source, { id: chunkId }),
    fingerprint: chunk?.fingerprint ?? '',
    status: resolution?.status ?? 'source_missing',
    text: chunk ? text.slice(chunk.start, chunk.end) : '',
    before: chunk ? text.slice(Math.max(0, chunk.start - 400), chunk.start) : '',
    after: chunk ? text.slice(chunk.end, Math.min(text.length, chunk.end + 400)) : '',
    extraction,
    risk: pageRoute?.reasons ?? formatRisk(meta.mode, chunk ? text.slice(chunk.start, chunk.end) : ''),
    render: meta.render_problem ?? null
  }
}

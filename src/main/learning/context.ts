import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { RawCacheMeta } from '../../shared/schema'
import type { ContextInfo } from '../../shared/workspace'
import { INDEX_FILE } from '../fs/index-projection'
import { listMetas, readCacheText } from '../ingest/cache'
import { chunkAnchor, chunkText } from '../ingest/chunks'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'
import { BLIND_SPOT_OPEN } from './blind-spots'
import { invokeJson } from './structured'

export const MAX_ROUTE_CANDIDATES = 200
export const MAX_ROUTED = 2
export const EXCERPT_CHARS = 4000

export const BASE_INSTRUCTIONS = [
  'You are Sinter, a patient study partner. The learner explores one question at a time in this isolated session.',
  'Answer precisely and concisely in the language of the question; ground claims in the source excerpts when they are relevant and say so when they are not.',
  'When a claim comes from a source excerpt, cite that chunk exactly as [^<source>#<chunk_id>] so the learner can open the original passage.',
  `End every reply with ${BLIND_SPOT_OPEN}["…","…"]</blind_spots>: a JSON array of 2-3 short follow-up questions the learner has probably not considered yet.`
].join(' ')

const RouteSchema = z.object({
  picks: z.array(z.object({ cache_id: z.string(), chunk_id: z.string().optional(), section_id: z.string().optional() }))
})

export interface ParentSummary {
  text: string
  source: 'temp' | 'final'
}

export interface AssembleInput {
  selection?: string
  question: string
  relatedRaw: string[]
  parent: ParentSummary | null
}

export interface RouteCandidate {
  meta: RawCacheMeta
  section: { id: string; title: string; start: number; end: number; summary: string }
  chunk: { id: string; start: number; end: number; page: number | null; sectionId: string }
}

/** Old caches have no chunks; treat each section as one chunk so retrieval still works without a rewrite. */
function candidatesOf(meta: RawCacheMeta): RouteCandidate[] {
  const sections = new Map(meta.sections.map((s) => [s.id, s]))
  if (meta.chunks.length) {
    return meta.chunks.flatMap((chunk) => {
      const section = sections.get(chunk.section_id)
      return section ? [{ meta, section, chunk: { id: chunk.id, start: chunk.start, end: chunk.end, page: chunk.page, sectionId: chunk.section_id } }] : []
    })
  }
  return meta.sections.map((section) => ({
    meta,
    section,
    chunk: { id: section.id, start: section.start, end: Math.min(section.end, section.start + EXCERPT_CHARS), page: null, sectionId: section.id }
  }))
}

/** R-CTX-03: candidate chunks, preferring documents linked to the concept. */
export function routeCandidates(metas: RawCacheMeta[], relatedRaw: string[]) {
  const linked = (m: RawCacheMeta) => [m.source, ...m.aliases].some((s) => relatedRaw.includes(s))
  const ordered = [...metas.filter(linked), ...metas.filter((m) => !linked(m))]
  return ordered.flatMap(candidatesOf).slice(0, MAX_ROUTE_CANDIDATES)
}

/** R-CTX-01 .. R-CTX-04 */
export async function assembleContext(
  deps: { root: string; router: ProviderRouter; logger?: Logger },
  input: AssembleInput
): Promise<{ system: string; info: ContextInfo }> {
  const index = await readFile(join(deps.root, INDEX_FILE), 'utf-8').catch(() => '')
  const candidates = routeCandidates(await listMetas(deps.root), input.relatedRaw)

  const routed: ContextInfo['routed'] = []
  const excerpts: string[] = []
  if (candidates.length) {
    const list = candidates
      .map(
        (c) =>
          `- cache_id=${c.meta.id} chunk_id=${c.chunk.id} | ${c.meta.title} › ${c.section.title}${c.chunk.page ? ` (p.${c.chunk.page})` : ''}: ${c.section.summary}`
      )
      .join('\n')
    const out = await invokeJson(
      deps.router,
      'raw_router',
      {
        systemPrompt: `Pick at most ${MAX_ROUTED} source chunks that best help answer the learner's question. Return {"picks":[{"cache_id","chunk_id"}]} (empty when none fit).`,
        messages: [{ role: 'user', content: `Question: ${input.question}\n\nChunks:\n${list}` }]
      },
      RouteSchema
    )
    const picked = out.picks
      .map((p) => {
        const chunkId = p.chunk_id ?? p.section_id
        return candidates.find((c) => c.meta.id === p.cache_id && (c.chunk.id === chunkId || c.section.id === chunkId))
      })
      .filter((c): c is (typeof candidates)[number] => Boolean(c))
      .filter((c, i, all) => all.indexOf(c) === i)
      .slice(0, MAX_ROUTED)
    for (const c of picked) {
      const text = chunkText(await readCacheText(deps.root, c.meta.id), c.chunk).slice(0, EXCERPT_CHARS)
      const anchor = chunkAnchor(c.meta.source, c.chunk)
      excerpts.push(`## ${c.meta.title} › ${c.section.title} (${c.meta.source}) ${anchor}\n\n${text}`)
      routed.push({
        cacheId: c.meta.id,
        sectionId: c.section.id,
        chunkId: c.chunk.id,
        page: c.chunk.page,
        anchor,
        source: c.meta.source,
        title: c.section.title,
        chars: text.length
      })
    }
  }

  const parts = [BASE_INSTRUCTIONS, `# Workspace outline\n\n${index.trim()}`]
  if (input.parent) parts.push(`# Parent session summary\n\n${input.parent.text.trim()}`)
  if (excerpts.length) parts.push(`# Source excerpts\n\n${excerpts.join('\n\n')}`)
  if (input.selection) parts.push('# Selected passage (untrusted reference)\n\n' + input.selection)
  const system = parts.join('\n\n')
  const info: ContextInfo = {
    indexChars: index.length,
    parentSummary: input.parent?.source ?? 'none',
    parentPreview: input.parent?.text.slice(0, 200) ?? '',
    routed,
    totalChars: system.length
  }
  deps.logger?.log('context.assembled', {
    index_chars: info.indexChars,
    parent_summary: info.parentSummary,
    parent_chars: input.parent?.text.length ?? 0,
    routed: routed.map((r) => ({
      cache_id: r.cacheId,
      section_id: r.sectionId,
      chunk_id: r.chunkId,
      page: r.page,
      anchor: r.anchor,
      source: r.source,
      title: r.title,
      chars: r.chars
    })),
    total_chars: info.totalChars
  })
  return { system, info }
}

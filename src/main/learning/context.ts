import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { RawCacheMeta } from '../../shared/schema'
import { MAX_MANUAL_SOURCES, SOURCE_BUDGET_CHARS, type ContextInfo } from '../../shared/workspace'
import { INDEX_FILE } from '../fs/index-projection'
import { listMetas, readCacheText } from '../ingest/cache'
import { chunkAnchor, chunkText } from '../ingest/chunks'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'
import { BLIND_SPOT_OPEN } from './blind-spots'
import { invokeJson, stableMessage } from './structured'

export const MAX_ROUTE_CANDIDATES = 200
export const MAX_ROUTED = 2
export const EXCERPT_CHARS = 4000
/** R-CTX-11: passages a person attaches to a session by hand, and the characters all excerpts together may take. */
export const MAX_MANUAL = MAX_MANUAL_SOURCES
export const EXCERPT_BUDGET = SOURCE_BUDGET_CHARS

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
  /** The whole chunk fits into the excerpt budget, so it can be injected without cutting. */
  fits: boolean
}

/** Old caches have no chunks; treat each section as one chunk so retrieval still works without a rewrite. */
export function candidatesOf(meta: RawCacheMeta): RouteCandidate[] {
  const sections = new Map(meta.sections.map((s) => [s.id, s]))
  if (meta.chunks.length) {
    return meta.chunks.flatMap((chunk) => {
      const section = sections.get(chunk.section_id)
      return section
        ? [{ meta, section, chunk: { id: chunk.id, start: chunk.start, end: chunk.end, page: chunk.page, sectionId: chunk.section_id }, fits: chunk.end - chunk.start <= EXCERPT_CHARS }]
        : []
    })
  }
  return meta.sections.map((section) => ({
    meta,
    section,
    chunk: { id: section.id, start: section.start, end: Math.min(section.end, section.start + EXCERPT_CHARS), page: null, sectionId: section.id },
    fits: section.end - section.start <= EXCERPT_CHARS
  }))
}

/** R-CTX-03: candidate chunks, preferring documents linked to the concept. */
/** R-CTX-03: documents take turns, one chunk each, so a long document cannot push the others out of the candidate list. */
function interleave(metas: RawCacheMeta[]): RouteCandidate[] {
  const lists = metas.map(candidatesOf)
  const out: RouteCandidate[] = []
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!)
  return out
}

export function routeCandidates(metas: RawCacheMeta[], relatedRaw: string[]) {
  const linked = (m: RawCacheMeta) => [m.source, ...m.aliases].some((s) => relatedRaw.includes(s))
  return [...interleave(metas.filter(linked)), ...interleave(metas.filter((m) => !linked(m)))].slice(0, MAX_ROUTE_CANDIDATES)
}

/** How many candidate chunks exist in all (before the list is cut at MAX_ROUTE_CANDIDATES). */
export const candidateCount = (metas: RawCacheMeta[]) => metas.reduce((n, m) => n + candidatesOf(m).length, 0)

/** R-CTX-03: question words that carry no topic; they never make a chunk relevant on their own. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'what', 'why', 'how', 'does', 'did', 'this', 'that', 'with', 'from', 'into', 'when', 'which',
  'who', 'whose', 'can', 'could', 'should', 'would', 'has', 'have', 'had', 'not', 'but', 'its', 'their', 'our', 'your', 'you', 'they',
  'them', 'there', 'here', 'about', 'than', 'then', 'also', 'only', 'such', 'these', 'those', 'more', 'most', 'some', 'any', 'all',
  'each', 'other', 'been', 'being', 'will', 'shall', 'may', 'might', 'must', 'out', 'use', 'used', 'using', 'between', 'based', 'given'
])
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu

/** R-CTX-03: words of three letters or more (without stop words) plus two-character CJK groups. */
export function questionTerms(question: string): string[] {
  const lower = question.normalize('NFKC').toLowerCase()
  const terms = new Set<string>()
  for (const run of lower.match(CJK_RUN) ?? []) for (let i = 0; i + 1 < run.length; i++) terms.add(run.slice(i, i + 2))
  for (const word of lower.replace(CJK_RUN, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]{2,}/gu) ?? []) if (!STOPWORDS.has(word)) terms.add(word)
  return [...terms]
}

/** Whole words for alphabetic terms, plain substrings for CJK groups; null when the question has no terms. */
export function termMatcher(terms: string[]): RegExp | null {
  if (!terms.length) return null
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.map((t) => (CJK.test(t) ? t : `\\b${t}\\b`)).join('|'), 'u')
}

/** The text injected for each picked chunk, and the record of it kept with the session. */
export async function renderPicked(root: string, picked: RouteCandidate[], manual = false): Promise<{ routed: ContextInfo['routed']; excerpts: string[] }> {
  const routed: ContextInfo['routed'] = []
  const excerpts: string[] = []
  for (const c of picked) {
    const text = chunkText(await readCacheText(root, c.meta.id), c.chunk).slice(0, EXCERPT_CHARS)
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
      chars: text.length,
      ...(manual ? { manual: true } : {})
    })
  }
  return { routed, excerpts }
}

/** What stands before and after the excerpts in a system prompt, kept so the excerpts can be swapped without searching the text. */
export interface SystemParts {
  head: string
  tail: string
  /** R-PROV-25: where the part that holds still across sessions (instructions and outline) ends inside `head`; a context stored without it is cached as one block. */
  split?: number
}

/**
 * R-PROV-25: the system prompt in two layers that change at different rates. The first (instructions and outline) is the same for every session of the workspace;
 * the second (parent summary, source excerpts, selected passage) is stable within a session, and only it is lost when the excerpts change.
 */
export function systemLayers(system: string, split: number | undefined): { text: string; cache: boolean }[] | undefined {
  if (!split || split <= 0 || split >= system.length) return undefined
  return [
    { text: system.slice(0, split), cache: true },
    { text: system.slice(split), cache: true }
  ]
}

const SELECTED_HEADING = '\n\n# Selected passage (untrusted reference)\n\n'

/** R-CTX-11: the system prompt with its `# Source excerpts` part replaced; everything before and after it stays byte for byte. */
export function withExcerpts(system: string, excerpts: string[], parts?: SystemParts): string {
  // The parts kept when the prompt was assembled say exactly where the excerpts go; searching the text for a heading could land inside a note, a summary or a source.
  if (parts) return parts.head + (excerpts.length ? `\n\n# Source excerpts\n\n${excerpts.join('\n\n')}` : '') + parts.tail
  // A context stored before the parts were kept can only be searched.
  const at = system.indexOf('\n\n# Source excerpts\n\n')
  // The whole heading line, not just its first words: a source's own heading of that name must not cut the system prompt short.
  const selected = system.indexOf(SELECTED_HEADING, Math.max(at, 0))
  const head = at >= 0 ? system.slice(0, at) : selected >= 0 ? system.slice(0, selected) : system
  const tail = selected >= 0 && selected > at ? system.slice(selected) : ''
  return head + (excerpts.length ? `\n\n# Source excerpts\n\n${excerpts.join('\n\n')}` : '') + tail
}

/** R-CTX-01 .. R-CTX-04 */
export async function assembleContext(
  deps: { root: string; router: ProviderRouter; logger?: Logger },
  input: AssembleInput
): Promise<{ system: string; info: ContextInfo; parts: SystemParts }> {
  const index = await readFile(join(deps.root, INDEX_FILE), 'utf-8').catch(() => '')
  const metas = await listMetas(deps.root)
  const candidates = routeCandidates(metas, input.relatedRaw)
  const truncated = Math.max(0, candidateCount(metas) - candidates.length)

  let route: 'none' | 'local' | 'model' = 'none'
  let picked: RouteCandidate[] = []
  if (candidates.length) {
    // R-CTX-03: one chunk that clearly answers the question and fits whole is selected without the model.
    // Documents are read one at a time and not kept, and reading stops as soon as a second hit shows there is no single answer.
    const matcher = termMatcher(questionTerms(input.question))
    const hits: RouteCandidate[] = []
    if (matcher) {
      for (const id of new Set(candidates.map((c) => c.meta.id))) {
        if (hits.length > 1) break
        // One source whose cache cannot be read is skipped; the turn goes on with the others.
        const text = await readCacheText(deps.root, id).catch((e: unknown) => (deps.logger?.log('error.caught', { where: 'context.cache', id, error: e as Error }), null))
        if (text === null) continue
        for (const c of candidates) {
          if (c.meta.id === id && matcher.test(`${c.section.title}\n${c.section.summary}\n${chunkText(text, c.chunk)}`.normalize('NFKC').toLowerCase())) hits.push(c)
          if (hits.length > 1) break
        }
      }
    }
    const only = hits.length === 1 ? hits[0]! : null
    if (only?.fits) {
      route = 'local'
      picked = [only]
    } else {
      route = 'model'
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
          ...stableMessage(`Chunks:\n${list}\n\n`, `Question: ${input.question}`)
        },
        RouteSchema
      )
      picked = out.picks
        .map((p) => {
          const chunkId = p.chunk_id ?? p.section_id
          return candidates.find((c) => c.meta.id === p.cache_id && (c.chunk.id === chunkId || c.section.id === chunkId))
        })
        .filter((c): c is RouteCandidate => Boolean(c))
        .filter((c, i, all) => all.indexOf(c) === i)
        .slice(0, MAX_ROUTED)
    }
  }

  const { routed, excerpts } = await renderPicked(deps.root, picked)

  const stableParts = [BASE_INSTRUCTIONS, `# Workspace outline\n\n${index.trim()}`]
  const headParts = [...stableParts]
  if (input.parent) headParts.push(`# Parent session summary\n\n${input.parent.text.trim()}`)
  const parts: SystemParts = { head: headParts.join('\n\n'), tail: input.selection ? SELECTED_HEADING + input.selection : '', split: stableParts.join('\n\n').length }
  const system = withExcerpts('', excerpts, parts)
  const info: ContextInfo = {
    indexChars: index.length,
    parentSummary: input.parent?.source ?? 'none',
    parentPreview: input.parent ? (input.parent.text.length > 200 ? `${input.parent.text.slice(0, 200)}…` : input.parent.text) : '',
    ...(input.parent ? { parentFull: input.parent.text } : {}),
    routed,
    totalChars: system.length
  }
  deps.logger?.log('context.assembled', {
    route,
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
    total_chars: info.totalChars,
    // R-CTX-03: chunks that did not fit into the candidate list at all.
    truncated_candidates: truncated
  })
  return { system, info, parts }
}

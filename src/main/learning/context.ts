import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { RawCacheMeta } from '../../shared/schema'
import type { ContextInfo } from '../../shared/workspace'
import { INDEX_FILE } from '../fs/index-projection'
import { listMetas, readCacheText } from '../ingest/cache'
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
  `End every reply with ${BLIND_SPOT_OPEN}["…","…"]</blind_spots>: a JSON array of 2-3 short follow-up questions the learner has probably not considered yet.`
].join(' ')

const RouteSchema = z.object({ picks: z.array(z.object({ cache_id: z.string(), section_id: z.string() })) })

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

/** R-CTX-03: candidate sections, preferring documents linked to the concept. */
export function routeCandidates(metas: RawCacheMeta[], relatedRaw: string[]) {
  const linked = (m: RawCacheMeta) => [m.source, ...m.aliases].some((s) => relatedRaw.includes(s))
  const ordered = [...metas.filter(linked), ...metas.filter((m) => !linked(m))]
  return ordered.flatMap((m) => m.sections.map((s) => ({ meta: m, section: s }))).slice(0, MAX_ROUTE_CANDIDATES)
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
      .map((c) => `- cache_id=${c.meta.id} section_id=${c.section.id} | ${c.meta.title} › ${c.section.title}: ${c.section.summary}`)
      .join('\n')
    const out = await invokeJson(
      deps.router,
      'raw_router',
      {
        systemPrompt: `Pick at most ${MAX_ROUTED} source sections that best help answer the learner's question. Return {"picks":[{"cache_id","section_id"}]} (empty when none fit).`,
        messages: [{ role: 'user', content: `Question: ${input.question}\n\nSections:\n${list}` }]
      },
      RouteSchema
    )
    const picked = out.picks
      .map((p) => candidates.find((c) => c.meta.id === p.cache_id && c.section.id === p.section_id))
      .filter((c): c is (typeof candidates)[number] => Boolean(c))
      .filter((c, i, all) => all.indexOf(c) === i)
      .slice(0, MAX_ROUTED)
    for (const c of picked) {
      const text = (await readCacheText(deps.root, c.meta.id)).slice(c.section.start, c.section.end).slice(0, EXCERPT_CHARS)
      excerpts.push(`## ${c.meta.title} › ${c.section.title} (${c.meta.source})\n\n${text}`)
      routed.push({ cacheId: c.meta.id, sectionId: c.section.id, source: c.meta.source, title: c.section.title, chars: text.length })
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
    routed: routed.map((r) => ({ cache_id: r.cacheId, section_id: r.sectionId, source: r.source, title: r.title, chars: r.chars })),
    total_chars: info.totalChars
  })
  return { system, info }
}

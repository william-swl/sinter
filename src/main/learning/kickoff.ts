import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { ROOT_PARENT, type RawCacheMeta } from '../../shared/schema'
import { readConceptFiles, type Concept } from '../fs/concepts'
import { parseConceptFile, stringifyConcept, updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type FileChange, type Writer } from '../fs/writer'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'
import type { QueueStore } from './queue-store'
import { slugify } from './slug'
import { invokeJson } from './structured'

export const KICKOFF_TEXT_CHARS = 12000
export const MAX_KICKOFF_CONCEPTS = 12
export const MAX_KICKOFF_QUESTIONS = 5
/** R-KICK-05: a document this short is seen whole by one call, so summaries, concepts and questions come together. */
export const SHORT_DOC_CHARS = KICKOFF_TEXT_CHARS

export const KickoffSchema = z.object({
  concepts: z.array(z.object({ title: z.string().min(1), parent: z.string().nullable(), summary: z.string() })),
  questions: z.array(z.object({ question: z.string().min(1), concept: z.string().nullable() }))
})
export type KickoffOutput = z.infer<typeof KickoffSchema>

export const ShortDocSchema = KickoffSchema.extend({
  summaries: z.array(z.object({ id: z.string(), summary: z.string() }))
})
export type ShortDocOutput = z.infer<typeof ShortDocSchema>

const SYSTEM = [
  'You build the concept skeleton of a learning workspace from a newly added document.',
  'Extract the core concepts as a shallow tree (reuse existing concept titles when they match), and 3 to 5 starter questions a learner should explore first.',
  'Write in the language of the document.'
].join(' ')

const SHORT_SYSTEM = [
  SYSTEM,
  'Also summarize every listed section in one sentence, keyed by its id.',
  'Return {"summaries":[{"id","summary"}],"concepts":[{"title","parent","summary"}],"questions":[{"question","concept"}]}.'
].join(' ')

/** R-KICK-05: one call that returns section summaries, concepts and starter questions for a short document. */
export async function extractShortDoc(root: string, router: ProviderRouter, meta: RawCacheMeta, text: string): Promise<ShortDocOutput> {
  const { concepts: existing } = await readConceptFiles(root)
  const outline = meta.sections.map((s) => `[${s.id}] ${s.title}`).join('\n')
  const prompt = [
    `Document: ${meta.title} (${meta.source})`,
    `Existing concepts: ${existing.map((c) => c.title).join('; ') || '(none)'}`,
    `Sections:\n${outline}`,
    `Text:\n${text.slice(0, SHORT_DOC_CHARS)}`
  ].join('\n\n')
  return invokeJson(router, 'wiki_compiler', { systemPrompt: SHORT_SYSTEM, messages: [{ role: 'user', content: prompt }] }, ShortDocSchema)
}

/** R-KICK-03: next `c_NN` id after the highest existing numeric id. */
export function nextConceptId(existing: string[]): () => string {
  let n = Math.max(0, ...existing.map((id) => Number(/^c_(\d+)$/.exec(id)?.[1] ?? 0)))
  return () => `c_${String(++n).padStart(2, '0')}`
}

export interface KickoffPlan {
  /** New concept files. */
  creates: FileChange[]
  /** Existing concepts that only gain this document in related_raw. */
  links: { file: string; related_raw: string[] }[]
  /** Concept id per output title slug, for questions. */
  idBySlug: Map<string, string>
  created: string[]
  linked: string[]
}

/** R-KICK-03: turn the model output into file changes (pure apart from reading `existing`). */
export function planKickoff(output: KickoffOutput, existing: Concept[], source: string, now: Date): KickoffPlan {
  const bySlug = new Map(existing.map((c) => [c.slug, c]))
  const nextId = nextConceptId(existing.map((c) => c.id))
  const idBySlug = new Map<string, string>()
  const fresh: { slug: string; id: string; title: string; parent: string | null; summary: string }[] = []
  const linked: string[] = []
  const creates: FileChange[] = []

  for (const c of output.concepts.slice(0, MAX_KICKOFF_CONCEPTS)) {
    const slug = slugify(c.title)
    if (idBySlug.has(slug)) continue
    const old = bySlug.get(slug)
    if (old) {
      idBySlug.set(slug, old.id)
      if (!old.related_raw.includes(source)) linked.push(old.slug)
    } else {
      const id = nextId()
      idBySlug.set(slug, id)
      fresh.push({ slug, id, title: c.title.trim(), parent: c.parent, summary: c.summary.trim() })
    }
  }

  const links = [...new Set(linked)].map((slug) => {
    const old = bySlug.get(slug)!
    return { file: old.file, related_raw: [...old.related_raw, source] }
  })
  // Parents named inside the output may point at each other (A under B under A): such a chain would leave them under nothing, so they go to the top.
  const parentWithin = new Map(fresh.map((c) => [c.slug, c.parent ? slugify(c.parent) : null] as const))
  const loops = (slug: string) => {
    const seen = new Set([slug])
    for (let at = parentWithin.get(slug); at; at = parentWithin.get(at)) {
      if (seen.has(at)) return true
      seen.add(at)
    }
    return false
  }
  for (const c of fresh) {
    const parentSlug = c.parent && !loops(c.slug) ? slugify(c.parent) : null
    // R-KICK-03: a parent is a concept from this output or an existing one, even when the output does not repeat it.
    const parent = parentSlug && parentSlug !== c.slug ? (idBySlug.get(parentSlug) ?? bySlug.get(parentSlug)?.id) : undefined
    const body = `## Summary\n\n${c.summary}\n\n## Sources\n\n- ${source}\n`
    creates.push({
      path: `concepts/${c.slug}.md`,
      content: stringifyConcept(
        { id: c.id, title: c.title, parent_id: parent ?? ROOT_PARENT, status: 'blind_spot', related_raw: [source], updated_at: now.toISOString() },
        body
      )
    })
  }
  return { creates, links, idBySlug, created: fresh.map((c) => c.slug), linked: [...new Set(linked)] }
}

export interface KickoffDeps {
  root: string
  writer: Writer
  router: ProviderRouter
  queue: QueueStore
  logger?: Logger
  now?: () => Date
}

/** R-KICK-01 .. R-KICK-05: `output` skips the model call when the plan was already produced (short documents). */
export async function runKickoff(deps: KickoffDeps, meta: RawCacheMeta, text: string, output?: KickoffOutput): Promise<KickoffPlan> {
  const { concepts: existing } = await readConceptFiles(deps.root)
  const now = deps.now?.() ?? new Date()
  let plan: KickoffPlan
  let questions: KickoffOutput['questions']
  if (output) {
    plan = planKickoff(output, existing, meta.source, now)
    questions = output.questions
  } else {
    const outline = meta.sections.map((s) => `- ${s.title}: ${s.summary}`).join('\n')
    const prompt = [
      `Document: ${meta.title} (${meta.source})`,
      `Existing concepts: ${existing.map((c) => c.title).join('; ') || '(none)'}`,
      `Sections:\n${outline}`,
      `Text:\n${text.slice(0, KICKOFF_TEXT_CHARS)}`
    ].join('\n\n')
    const generated = await invokeJson(deps.router, 'wiki_compiler', { systemPrompt: SYSTEM, messages: [{ role: 'user', content: prompt }] }, KickoffSchema)
    plan = planKickoff(generated, existing, meta.source, now)
    questions = generated.questions
  }

  // Linked concepts: add the source to related_raw without touching anything else (R-FS-05).
  // Each linked note is written only if it is still what was read; when a note changed meanwhile, it is read again and its own list is kept.
  for (let attempt = 0; ; attempt++) {
    const changes: FileChange[] = [...plan.creates]
    for (const link of plan.links) {
      const current = await readFile(join(deps.root, link.file), 'utf-8')
      // Only this source is added to what the note lists now: the list read when the plan was made may hold a link the person has removed since.
      const parsed = parseConceptFile(current)
      const related = parsed.ok ? [...new Set([...(parsed.frontmatter.related_raw ?? []), meta.source])] : link.related_raw
      changes.push({ path: link.file, content: updateFrontmatter(current, { related_raw: related }), expected: sha256(current) })
    }
    if (!changes.length) break
    try {
      await deps.writer.commit(changes, { actor: 'system', reason: `kickoff ${meta.source}` })
      break
    } catch (e) {
      if (!(e instanceof VersionConflict) || attempt >= 2) throw e
    }
  }

  for (const q of questions.slice(0, MAX_KICKOFF_QUESTIONS)) {
    const conceptId = q.concept ? (plan.idBySlug.get(slugify(q.concept)) ?? existing.find((c) => c.slug === slugify(q.concept!))?.id ?? null) : null
    await deps.queue.add({ question: q.question, source: 'kickoff', parent_concept_id: conceptId, source_ref: { type: 'raw', id_or_url: meta.source, excerpt: '' } })
  }
  deps.logger?.log('kickoff.done', { source: meta.source, created: plan.created, linked: plan.linked, questions: Math.min(questions.length, MAX_KICKOFF_QUESTIONS) })
  return plan
}

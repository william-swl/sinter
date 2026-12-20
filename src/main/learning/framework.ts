import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CONCEPT_COVERAGES, CONCEPT_ROLES, ROOT_PARENT, type ConceptCoverage, type RawCacheMeta } from '../../shared/schema'
import { SearchDegraded, type SearchHit } from '../browser/search'
import { readConceptFiles, type Concept } from '../fs/concepts'
import { parseConceptFile, stringifyConcept, updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type FileChange, type Writer } from '../fs/writer'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'
import { wouldCycle } from './graph'
import type { QueueStore } from './queue-store'
import { slugify } from './slug'
import { invokeJson, stableMessage } from './structured'

export const FRAMEWORK_TEXT_CHARS = 12000
export const MAX_FRAMEWORK_NODES = 30
/** R-FW-06: how many entry questions one update puts in the queue. */
export const MAX_ENTRY_QUESTIONS = 2
/** A document this short is seen whole by one call, so summaries and the framework come together (R-KICK-05). */
export const SHORT_DOC_CHARS = FRAMEWORK_TEXT_CHARS

export const FrameworkNodeSchema = z.object({
  title: z.string().min(1),
  parent: z.string().nullable(),
  summary: z.string(),
  role: z.enum(CONCEPT_ROLES).optional(),
  coverage: z.enum(CONCEPT_COVERAGES).optional(),
  /** Titles of the nodes to learn first. */
  prereqs: z.array(z.string()).optional(),
  /** The question that gets a learner into this node. */
  question: z.string().optional()
})
export const FrameworkSchema = z.object({ concepts: z.array(FrameworkNodeSchema) })
export type FrameworkOutput = z.infer<typeof FrameworkSchema>
export const ShortDocSchema = FrameworkSchema.extend({ summaries: z.array(z.object({ id: z.string(), summary: z.string() })) })
export type ShortDocOutput = z.infer<typeof ShortDocSchema>

const SYSTEM = [
  'You maintain the domain framework of a learning workspace: a shallow tree of pillars, topics and concepts, plus the order in which they should be learned.',
  'Use the new document, the existing framework, the web notes (if any) and what you know of the field.',
  'Return every node that is new or changes; reuse the exact title of an existing node to update it. Never rename or move a node marked [locked].',
  'role: pillar (a main area of the field), topic (a module), concept (a single piece of knowledge). coverage: covered or partial when this document (or earlier sources) treats it, uncovered for a gap the field knows but no source covers.',
  'prereqs lists titles to learn first. question is one question that gets a learner into the node, only for nodes worth starting from.',
  'Write in the language of the document.'
].join(' ')

const SHORT_SYSTEM = [
  SYSTEM,
  'Also summarize every listed section in one sentence, keyed by its id.',
  'Return {"summaries":[{"id","summary"}],"concepts":[{"title","parent","summary","role","coverage","prereqs","question"}]}.'
].join(' ')

/** R-FW-02: a line per existing node, so the model sees the whole framework, its prerequisites and what is locked. */
export function describeFramework(concepts: Concept[]): string {
  if (!concepts.length) return '(none)'
  const title = new Map(concepts.map((c) => [c.id, c.title]))
  return concepts
    .map((c) => {
      const tags = [c.role ?? 'concept', c.coverage ?? (c.related_raw.length ? 'covered' : 'uncovered'), c.status, ...(c.locked ? ['locked'] : [])]
      const parent = c.parent_id === ROOT_PARENT ? '' : ` parent="${title.get(c.parent_id) ?? c.parent_id}"`
      const pre = c.prereqs?.length ? ` prereqs=${JSON.stringify(c.prereqs.map((id) => title.get(id) ?? id))}` : ''
      return `- ${c.title} [${tags.join(', ')}]${parent}${pre}`
    })
    .join('\n')
}

function describeNotes(hits: SearchHit[]): string {
  return hits.map((h) => `- ${h.title} (${h.url}): ${h.snippet}`).join('\n')
}

export interface FrameworkDeps {
  root: string
  writer: Writer
  router: ProviderRouter
  queue: QueueStore
  logger?: Logger
  now?: () => Date
  /** R-FW-03: the quiet web search; without it, or when `webSearch` is off, the framework uses the sources and prior knowledge only. */
  search?: (queries: string[], signal: AbortSignal) => Promise<SearchHit[]>
  webSearch?: boolean
  signal?: AbortSignal
}

/** R-FW-03: the queries are the document and the top-level areas already in the framework; no extra model call. */
export function searchQueries(meta: RawCacheMeta, existing: Concept[]): string[] {
  const tops = existing.filter((c) => c.parent_id === ROOT_PARENT).map((c) => c.title)
  return [...new Set([meta.title, ...tops.slice(0, 2)].map((q) => q.trim()).filter(Boolean))]
}

/** R-FW-03: web notes for the prompt. A search that cannot go on is logged as degraded and gives no notes; it never fails the update. */
export async function webNotes(deps: Pick<FrameworkDeps, 'search' | 'webSearch' | 'logger' | 'signal'>, meta: RawCacheMeta, existing: Concept[]): Promise<string> {
  if (!deps.search || deps.webSearch === false) return ''
  const signal = deps.signal ?? new AbortController().signal
  try {
    return describeNotes(await deps.search(searchQueries(meta, existing), signal))
  } catch (e) {
    if (signal.aborted) throw e
    deps.logger?.log('ingest.degraded', { where: 'framework.web_search', source: meta.source, reason: e instanceof SearchDegraded ? e.reason : 'error' })
    return ''
  }
}

/** R-PROV-25: the framework as it stands leads the message, so calls for different documents share that prefix. */
function requestFor(meta: RawCacheMeta, existing: Concept[], notes: string, body: string, systemPrompt: string) {
  const changing = [`Document: ${meta.title} (${meta.source})`, ...(notes ? [`Web notes:\n${notes}`] : []), body].join('\n\n')
  return { systemPrompt, ...stableMessage(`Existing framework:\n${describeFramework(existing)}\n\n`, changing) }
}

/** R-KICK-05: one call that returns section summaries and the framework update for a short document. */
export async function extractShortDoc(root: string, router: ProviderRouter, meta: RawCacheMeta, text: string, notes = ''): Promise<ShortDocOutput> {
  const { concepts: existing } = await readConceptFiles(root)
  const outline = meta.sections.map((s) => `[${s.id}] ${s.title}`).join('\n')
  return invokeJson(router, 'wiki_compiler', requestFor(meta, existing, notes, `Sections:\n${outline}\n\nText:\n${text.slice(0, SHORT_DOC_CHARS)}`, SHORT_SYSTEM), ShortDocSchema)
}

/** R-KICK-03: next `c_NN` id after the highest existing numeric id. */
export function nextConceptId(existing: string[]): () => string {
  let n = Math.max(0, ...existing.map((id) => Number(/^c_(\d+)$/.exec(id)?.[1] ?? 0)))
  return () => `c_${String(++n).padStart(2, '0')}`
}

/** What an update changes in a file that already exists. */
export interface FrameworkUpdate {
  file: string
  /** Structure fields are left out for a locked node (R-FW-05). */
  patch: Record<string, unknown>
  addSource: boolean
}

export interface FrameworkPlan {
  creates: FileChange[]
  updates: FrameworkUpdate[]
  /** Concept id per output title slug. */
  idBySlug: Map<string, string>
  /** The entry question offered per concept id, in the order of the output. */
  questions: Map<string, string>
  created: string[]
  linked: string[]
}

/** R-FW-04: whether `from` already has `target` among its prerequisites, directly or through others. */
function dependsOn(edges: Map<string, string[]>, from: string, target: string, seen = new Set<string>()): boolean {
  if (from === target) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (edges.get(from) ?? []).some((next) => dependsOn(edges, next, target, seen))
}

/** R-FW-02 .. R-FW-05: turn the model output into file changes (pure apart from reading `existing`). */
export function planFramework(output: FrameworkOutput, existing: Concept[], source: string, now: Date, taken: ReadonlySet<string> = new Set()): FrameworkPlan {
  const bySlug = new Map(existing.map((c) => [c.slug, c]))
  const nextId = nextConceptId(existing.map((c) => c.id))
  const idBySlug = new Map<string, string>()
  const nodes: { node: FrameworkOutput['concepts'][number]; slug: string; id: string; old: Concept | undefined }[] = []
  for (const node of output.concepts.slice(0, MAX_FRAMEWORK_NODES)) {
    const slug = slugify(node.title)
    if (idBySlug.has(slug)) continue
    const old = bySlug.get(slug)
    const id = old?.id ?? nextId()
    idBySlug.set(slug, id)
    nodes.push({ node, slug, id, old })
  }
  const known = new Set([...existing.map((c) => c.id), ...nodes.map((n) => n.id)])
  const resolve = (title: string | null | undefined) => (title ? (idBySlug.get(slugify(title)) ?? bySlug.get(slugify(title))?.id) : undefined)

  // R-FW-04: parents and prerequisites are placed one at a time and only kept when they leave the tree and the prerequisite graph acyclic.
  const parents = new Map<string, string>([...existing.map((c) => [c.id, c.parent_id] as const), ...nodes.filter((n) => !n.old).map((n) => [n.id, ROOT_PARENT] as const)])
  const prereqs = new Map<string, string[]>(existing.map((c) => [c.id, c.prereqs ?? []]))
  const questions = new Map<string, string>()
  const creates: FileChange[] = []
  const updates: FrameworkUpdate[] = []
  const created: string[] = []
  const linked: string[] = []

  for (const { node, slug, id, old } of nodes) {
    const open = !old?.locked
    if (open) {
      const parent = resolve(node.parent)
      if (parent && parent !== id && !wouldCycle(parents, id, parent)) parents.set(id, parent)
      if (node.prereqs) {
        const kept: string[] = []
        for (const title of node.prereqs) {
          const p = resolve(title)
          if (!p || p === id || !known.has(p) || kept.includes(p) || dependsOn(prereqs, p, id)) continue
          kept.push(p)
          prereqs.set(id, kept)
        }
        prereqs.set(id, kept)
      }
    }
    if (node.question?.trim()) questions.set(id, node.question.trim())

    // A node the sources do not cover has no source behind it; one that is covered gains this document.
    const gap = node.coverage === 'uncovered'
    if (old) {
      const patch: Record<string, unknown> = {}
      // A gap never takes back what an earlier source already covers.
      const coverage: ConceptCoverage | undefined = gap && old.related_raw.length ? undefined : node.coverage
      if (coverage && coverage !== old.coverage) patch.coverage = coverage
      if (open) {
        if (parents.get(id) !== old.parent_id) patch.parent_id = parents.get(id)
        if (node.role && node.role !== old.role) patch.role = node.role
        if (node.prereqs && JSON.stringify(prereqs.get(id)) !== JSON.stringify(old.prereqs ?? [])) patch.prereqs = prereqs.get(id)
      }
      const addSource = !gap && !old.related_raw.includes(source)
      if (addSource || Object.keys(patch).length) {
        updates.push({ file: old.file, patch, addSource })
        linked.push(old.slug)
      }
    } else {
      // A file that is there but cannot be read (it is reported as invalid) still holds its name: the new note takes the next free one instead of colliding with it on every try.
      let fileSlug = slug
      for (let n = 2; taken.has(fileSlug); n++) fileSlug = `${slug}-${n}`
      created.push(fileSlug)
      const body = `## Summary\n\n${node.summary.trim()}\n${gap ? '' : `\n## Sources\n\n- ${source}\n`}`
      const meta: Record<string, unknown> = {
        id,
        title: node.title.trim(),
        parent_id: parents.get(id) ?? ROOT_PARENT,
        status: 'blind_spot',
        related_raw: gap ? [] : [source],
        ...(node.role ? { role: node.role } : {}),
        ...(node.coverage ? { coverage: node.coverage } : {}),
        ...(prereqs.get(id)?.length ? { prereqs: prereqs.get(id) } : {}),
        updated_at: now.toISOString()
      }
      // A new note is written only where nothing exists yet: a same-named file that appeared meanwhile is never overwritten.
      creates.push({ path: `concepts/${fileSlug}.md`, content: stringifyConcept(meta, body), expected: null })
    }
  }
  return { creates, updates, idBySlug, questions, created, linked: [...new Set(linked)] }
}

const ROLE_ORDER = { concept: 0, topic: 1, pillar: 2 } as const
const COVERAGE_ORDER = { covered: 0, partial: 1, uncovered: 2 } as const

/** R-FW-06: the nodes to start from: not mastered, every prerequisite mastered, learnable pieces before areas, covered before gaps, then the order of the update; at most {@link MAX_ENTRY_QUESTIONS}. */
export function pickEntries(concepts: Concept[], questions: Map<string, string>): { id: string; question: string }[] {
  const byId = new Map(concepts.map((c) => [c.id, c]))
  const asked = [...questions.keys()]
  return concepts
    .map((c) => ({ c, order: asked.indexOf(c.id) }))
    .filter(({ c }) => questions.has(c.id) && c.status !== 'mastered' && (c.prereqs ?? []).every((p) => !byId.has(p) || byId.get(p)!.status === 'mastered'))
    .sort(
      (a, b) =>
        ROLE_ORDER[a.c.role ?? 'concept'] - ROLE_ORDER[b.c.role ?? 'concept'] ||
        COVERAGE_ORDER[a.c.coverage ?? (a.c.related_raw.length ? 'covered' : 'uncovered')] - COVERAGE_ORDER[b.c.coverage ?? (b.c.related_raw.length ? 'covered' : 'uncovered')] ||
        a.order - b.order
    )
    .slice(0, MAX_ENTRY_QUESTIONS)
    .map(({ c }) => ({ id: c.id, question: questions.get(c.id)! }))
}

/** R-FW-02 .. R-FW-07: `output` skips the model call when the update was already produced (short documents). */
export async function runFramework(deps: FrameworkDeps, meta: RawCacheMeta, text: string, output?: FrameworkOutput): Promise<FrameworkPlan> {
  const { concepts: existing, invalid } = await readConceptFiles(deps.root)
  const now = deps.now?.() ?? new Date()
  let generated = output
  if (!generated) {
    const notes = await webNotes(deps, meta, existing)
    const sections = meta.sections.map((s) => `- ${s.title}: ${s.summary}`).join('\n')
    generated = await invokeJson(deps.router, 'wiki_compiler', requestFor(meta, existing, notes, `Sections:\n${sections}\n\nText:\n${text.slice(0, FRAMEWORK_TEXT_CHARS)}`, SYSTEM), FrameworkSchema)
  }
  const occupied = (files: { file: string }[]) => new Set(files.map((i) => i.file.replace(/^concepts\//, '').replace(/\.md$/, '')))
  let plan = planFramework(generated, existing, meta.source, now, occupied(invalid))

  // R-FW-07: one snapshot for the whole update. Each existing note is written only if it is still what was read, and each new one only where no file exists yet.
  // After a conflict the update is planned again over what is on disk now, so parents and prerequisites are checked against it (no loop through a note added meanwhile) and a note that was deleted is skipped.
  for (let attempt = 0; ; attempt++) {
    if (deps.signal?.aborted) throw new Error('Framework update aborted')
    if (attempt > 0) {
      const again = await readConceptFiles(deps.root)
      plan = planFramework(generated, again.concepts, meta.source, now, occupied(again.invalid))
    }
    const changes: FileChange[] = [...plan.creates]
    for (const u of plan.updates) {
      const current = await readFile(join(deps.root, u.file), 'utf-8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : Promise.reject(e)))
      if (current === null) continue
      const parsed = parseConceptFile(current)
      const patch: Record<string, unknown> = { ...u.patch }
      if (u.addSource && parsed.ok) patch.related_raw = [...new Set([...(parsed.frontmatter.related_raw ?? []), meta.source])]
      else if (u.addSource) continue
      if (parsed.ok && parsed.frontmatter.locked) for (const key of ['parent_id', 'role', 'prereqs']) delete patch[key]
      if (!Object.keys(patch).length) continue
      changes.push({ path: u.file, content: updateFrontmatter(current, { ...patch, updated_at: now.toISOString() }), expected: sha256(current) })
    }
    if (!changes.length) break
    try {
      await deps.writer.commit(changes, { actor: 'system', reason: `framework ${meta.source}` })
      break
    } catch (e) {
      if (!(e instanceof VersionConflict) || attempt >= 2) throw e
    }
  }

  if (deps.signal?.aborted) throw new Error('Framework update aborted')
  const { concepts } = await readConceptFiles(deps.root)
  // A concept that still has an entry question waiting from an earlier update is not asked about again.
  const waiting = new Set(deps.queue.all().filter((q) => q.source === 'kickoff' && q.status !== 'resolved' && !q.archived).map((q) => q.parent_concept_id))
  const entries = pickEntries(concepts, new Map([...plan.questions].filter(([id]) => !waiting.has(id))))
  for (const e of entries) await deps.queue.add({ question: e.question, source: 'kickoff', parent_concept_id: e.id, source_ref: { type: 'raw', id_or_url: meta.source, excerpt: '' } })
  deps.logger?.log('kickoff.done', { source: meta.source, created: plan.created, linked: plan.linked, questions: entries.length })
  return plan
}

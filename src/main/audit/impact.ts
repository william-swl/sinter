import { readOptional } from '../fs/read'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { claimSections, readClaimFiles, type Claim } from '../fs/claims'
import { loadConceptTree } from '../fs/concepts'
import { updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type Writer } from '../fs/writer'
import { listMetas, readCacheText } from '../ingest/cache'
import { chunkAnchor } from '../ingest/chunks'
import { invokeJson } from '../learning/structured'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'

export const IMPACT_DIR = '.workbench/impacts'
const STATE_FILE = `${IMPACT_DIR}/state.json`
const PASSAGES = 5
const PASSAGE_CHARS = 1000

export interface ImpactRecord {
  /** Hash of the failure condition text, so a reworded condition is a new one. */
  condition_id: string
  condition: string
  /** Where the triggering text is: an anchor into raw/, or a concept file. */
  anchor: string
  excerpt: string
  detected_at: string
  acknowledged: boolean
}
const RecordSchema = z.object({ condition_id: z.string(), condition: z.string(), anchor: z.string(), excerpt: z.string(), detected_at: z.string(), acknowledged: z.boolean() })
const StateSchema = z.object({
  raw: z.array(z.string()).default([]),
  concepts: z.record(z.string(), z.string()).default({}),
  /** Material that was scanned but whose check failed for some claims: only those claims are tried again, not everything that material relates to. */
  retry: z.record(z.string(), z.array(z.string())).default({})
})

/** R-AUD-07: the numbered or bulleted lines of `## Failure conditions`: the conditions the person confirmed. */
export function failureConditions(body: string): string[] {
  return claimSections(body)['Failure conditions']
    .split('\n')
    .map((l) => l.replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim())
    .filter(Boolean)
}

/** Two-letter words that say nothing about what a passage is about; other short words ("AI", "US", "Q1") do. */
const SHORT_STOP = new Set(['of', 'to', 'in', 'is', 'it', 'on', 'at', 'by', 'as', 'an', 'or', 'if', 'be', 'we', 'he', 'me', 'my', 'no', 'so', 'up', 'do', 'go', 'am', 'the'])
const tokens = (s: string) => {
  const out = new Set<string>()
  for (const word of s.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    // Chinese and Latin text written together ("AI模型2024") are different words: split where the script changes.
    for (const w of word.match(/\p{Script=Han}+|[^\p{Script=Han}]+/gu) ?? []) {
      if (/^\p{Script=Han}+$/u.test(w)) {
        // A single character is a word of its own; longer runs are matched in pairs.
        if (w.length === 1) out.add(w)
        else for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2))
      } else if (w.length >= 3 || (w.length === 2 && !SHORT_STOP.has(w))) out.add(w)
    }
  }
  return out
}

/** The few passages that share the most words with a condition; only these are shown to the model. */
export function topPassages<T extends { text: string }>(condition: string, passages: readonly T[], n = PASSAGES): T[] {
  const want = tokens(condition)
  return passages
    .map((p) => ({ p, score: [...tokens(p.text)].filter((t) => want.has(t)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.p)
}

const recordPath = (id: string) => `${IMPACT_DIR}/${id}.json`
export async function readImpacts(root: string, claimId: string): Promise<ImpactRecord[]> {
  let text: string
  try {
    text = await readFile(join(root, recordPath(claimId)), 'utf-8')
  } catch (e) {
    // Only "there is no file" means "no records". A file that cannot be read or parsed is not an empty list: the alert would be cleared unseen.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  return z.array(RecordSchema).parse(JSON.parse(text))
}
/** Null only when no scan has run yet. A state file that cannot be read is an error: treating it as a first scan would write everything new into the baseline and never report it. */
async function readState(root: string): Promise<z.infer<typeof StateSchema> | null> {
  const text = await readOptional(join(root, STATE_FILE))
  return text === null ? null : StateSchema.parse(JSON.parse(text))
}

const OutputSchema = z.object({ hit: z.boolean(), anchor: z.string().optional() })
const SYSTEM = [
  'A learner wrote a condition under which a claim would be shown wrong. Decide whether any given passage reports exactly that happening.',
  'Return JSON {"hit":true|false,"anchor":"<anchor of the one passage>"}. Say hit only if a passage states the condition is met, not if it merely discusses the topic.',
  'Use only the passages given; never invent an anchor.'
].join(' ')

interface Candidate {
  anchor: string
  text: string
}

export interface ImpactDeps {
  root: string
  writer: Writer
  router: ProviderRouter | null
  now?: () => Date
  logger?: Logger
}

/**
 * R-AUD-07: new material (a newly indexed document, or a concept whose text changed) is compared with the
 * failure conditions the person confirmed on the claims it relates to. A hit sets the claim's `impact_alert`
 * and records the triggering passage. Nothing else about the claim changes.
 */
export async function scanImpacts(deps: ImpactDeps): Promise<{ checked: number; alerts: number }> {
  const { root, writer, router } = deps
  const metas = await listMetas(root)
  const concepts = (await loadConceptTree(root)).nodes.map((n) => n.concept)
  const claims = (await readClaimFiles(root)).claims
  let state: Awaited<ReturnType<typeof readState>>
  try {
    state = await readState(root)
  } catch (e) {
    deps.logger?.log('error.caught', { where: 'audit.impact.state', error: e as Error })
    return { checked: 0, alerts: 0 }
  }
  const conceptHashes = Object.fromEntries(concepts.map((c) => [c.id, sha256(c.body).slice(0, 16)]))
  const save = async (next: z.infer<typeof StateSchema>) => {
    await mkdir(join(root, IMPACT_DIR), { recursive: true })
    await writer.commit([{ path: STATE_FILE, content: `${JSON.stringify(next, null, 2)}\n` }], { actor: 'system', reason: 'impact scan state' })
  }
  // First scan of a project: everything already there is the baseline, not news.
  if (!state) {
    await save({ raw: metas.map((m) => m.id), concepts: conceptHashes, retry: {} })
    return { checked: 0, alerts: 0 }
  }
  if (!router || !router.hasRoute('evidence_auditor')) return { checked: 0, alerts: 0 }

  const newMetas = metas.filter((m) => !state.raw.includes(m.id) || state.retry[m.id])
  // A concept created since the last scan has no recorded hash, so it counts as changed too.
  const changed = concepts.filter((c) => state.concepts[c.id] !== conceptHashes[c.id] || state.retry[c.id])
  // Claims whose check failed, per material: only these are asked again next time.
  const owed = new Map<string, Set<string>>()
  const owe = (material: string, claim: string) => owed.set(material, (owed.get(material) ?? new Set()).add(claim))
  // A material that is only here for a retry (its text did not change) is checked for the claims it owes, no others.
  const onlyOwed = (id: string, isNew: boolean) => (isNew || !state.retry[id] ? null : new Set(state.retry[id]))
  // What could not be checked keeps its old mark, so the next scan tries again.
  const failedRaw = new Set<string>()
  const failedConcepts = new Set<string>()
  let checked = 0
  let alerts = 0
  const now = (deps.now?.() ?? new Date()).toISOString()

  const material: { id: string; only: Set<string> | null; related: (claim: Claim) => boolean; candidates: () => Promise<Candidate[]>; failed: () => void }[] = [
    ...newMetas.map((meta) => ({
      id: meta.id,
      only: onlyOwed(meta.id, !state.raw.includes(meta.id)),
      failed: () => failedRaw.add(meta.id),
      related: (claim: Claim) => claim.related_raw.some((f) => f === meta.source || meta.aliases.includes(f)) || concepts.some((c) => claim.related_concepts.includes(c.id) && c.related_raw.some((f) => f === meta.source || meta.aliases.includes(f))),
      candidates: async (): Promise<Candidate[]> => {
        const text = await readCacheText(root, meta.id)
        return meta.chunks.map((chunk) => ({ anchor: chunkAnchor(meta.source, chunk), text: text.slice(chunk.start, chunk.end).slice(0, PASSAGE_CHARS) }))
      }
    })),
    ...changed.map((c) => ({
      id: c.id,
      only: onlyOwed(c.id, state.concepts[c.id] !== conceptHashes[c.id]),
      failed: () => failedConcepts.add(c.id),
      related: (claim: Claim) => claim.related_concepts.includes(c.id),
      candidates: async (): Promise<Candidate[]> =>
        c.body
          .split(/\n\s*\n/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => ({ anchor: `[[${c.slug}]]`, text: t.slice(0, PASSAGE_CHARS) }))
    }))
  ]

  for (const item of material) {
    const relevant = claims.filter(item.related).filter((c) => !item.only || item.only.has(c.id))
    if (!relevant.length) continue
    let candidates: Candidate[]
    try {
      candidates = await item.candidates()
    } catch (e) {
      // One source whose cache cannot be read does not stop the others.
      deps.logger?.log('error.caught', { where: 'audit.impact.candidates', error: e as Error })
      // A material that was only here to be checked for the claims it owes keeps owing exactly those; marking it failed would turn the next scan into a full one.
      if (item.only) for (const claimId of item.only) owe(item.id, claimId)
      else item.failed()
      continue
    }
    for (const claim of relevant) {
      // A record file that exists but cannot be read is not started over (that would erase what was raised and acknowledged): this claim is skipped.
      let records: ImpactRecord[]
      try {
        records = await readImpacts(root, claim.id)
      } catch (e) {
        deps.logger?.log('error.caught', { where: 'audit.impact.records', id: claim.id, error: e as Error })
        owe(item.id, claim.id)
        continue
      }
      let raised = false
      for (const condition of failureConditions(claim.body)) {
        const picks = topPassages(condition, candidates)
        if (!picks.length) continue
        checked++
        // Paragraphs of one concept share its anchor: each gets its own number for the model to name, and the record keeps the real anchor.
        const labelled = picks.map((p, i) => ({ ...p, label: picks.filter((q) => q.anchor === p.anchor).length > 1 ? `${p.anchor}#p${i + 1}` : p.anchor }))
        const listing = labelled.map((p) => `${p.label}\n${p.text}`).join('\n\n')
        let out
        try {
          out = await invokeJson(router, 'evidence_auditor', { systemPrompt: SYSTEM, messages: [{ role: 'user', content: `PASSAGES:\n${listing}\n\nCONDITION: ${condition}` }] }, OutputSchema)
        } catch (e) {
          deps.logger?.log('error.caught', { where: 'audit.impact', id: claim.id, error: e as Error })
          owe(item.id, claim.id)
          continue
        }
        const hit = out.hit ? labelled.find((p) => p.label === out.anchor) : undefined
        if (!hit) continue
        const condition_id = sha256(condition).slice(0, 12)
        // The same condition triggered by the same passage is reported once, even after it was acknowledged.
        // A concept has one anchor for all its paragraphs, so a new paragraph is a new passage.
        if (records.some((r) => r.condition_id === condition_id && r.anchor === hit.anchor && r.excerpt === hit.text)) continue
        records.push({ condition_id, condition, anchor: hit.anchor, excerpt: hit.text, detected_at: now, acknowledged: false })
        raised = true
        alerts++
      }
      if (raised) {
        // One commit for the records and the alert, like acknowledging: they can never disagree. A conflict leaves this material unmarked, so the next scan tries again.
        await mkdir(join(root, IMPACT_DIR), { recursive: true })
        let raw: string
        try {
          raw = await readFile(join(root, claim.file), 'utf-8')
        } catch (e) {
          deps.logger?.log('error.caught', { where: 'audit.impact.claim', id: claim.id, error: e as Error })
          // Deleted while the scan ran: that claim is skipped. A file that is only busy or unreadable for now still has this alert to raise, so it is owed.
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') owe(item.id, claim.id)
          continue
        }
        try {
          await writer.commit(
            [
              { path: recordPath(claim.id), content: `${JSON.stringify(records, null, 2)}\n` },
              { path: claim.file, content: updateFrontmatter(raw, { impact_alert: true }), expected: sha256(raw) }
            ],
            { actor: 'system', reason: `impact ${claim.id}` }
          )
        } catch (e) {
          if (!(e instanceof VersionConflict)) throw e
          deps.logger?.log('error.caught', { where: 'audit.impact.conflict', id: claim.id, error: e })
          owe(item.id, claim.id)
        }
      }
    }
  }
  const kept = { ...conceptHashes }
  for (const id of failedConcepts) {
    if (state.concepts[id] !== undefined) kept[id] = state.concepts[id]
    else delete kept[id]
  }
  await save({ raw: metas.filter((m) => !failedRaw.has(m.id)).map((m) => m.id), concepts: kept, retry: Object.fromEntries([...owed].map(([id, set]) => [id, [...set]])) })
  return { checked, alerts }
}

/** R-AUD-07: the person has seen the alert. Clears `impact_alert` and keeps the record, so it is not raised again. */
export async function acknowledgeImpact(deps: { root: string; writer: Writer }, input: { id: string; hash: string }): Promise<'ok' | 'conflict' | 'invalid'> {
  if (!/^cl_[0-9A-Za-z]+$/.test(input.id)) return 'invalid'
  const claim = (await readClaimFiles(deps.root)).claims.find((c) => c.id === input.id)
  if (!claim) return 'conflict'
  const raw = await readOptional(join(deps.root, claim.file))
  if (raw === null || sha256(raw) !== input.hash) return 'conflict'
  const records = (await readImpacts(deps.root, claim.id)).map((r) => ({ ...r, acknowledged: true }))
  // One commit for both files: the alert and the list it points to can never disagree.
  try {
    await deps.writer.commit(
      [
        { path: recordPath(claim.id), content: `${JSON.stringify(records, null, 2)}\n` },
        { path: claim.file, content: updateFrontmatter(raw, { impact_alert: false }), expected: input.hash }
      ],
      { actor: 'user', reason: `acknowledge impact ${claim.id}` }
    )
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
  return 'ok'
}

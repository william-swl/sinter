import { join } from 'node:path'
import { z } from 'zod'
import { EvidenceAuditSchema, STATEMENT_VERDICTS, type AuditStatement, type EvidenceAudit } from '../../shared/audit'
import type { LedgerEntry, ResolvedSource } from '../../shared/sources'
import { sha256 } from '../fs/internal-writes'
import { readOptional } from '../fs/read'
import type { Writer } from '../fs/writer'
import { listMetas } from '../ingest/cache'
import { readSourcePassage, resolveCitations } from '../ingest/citations'
import { invokeJson } from '../learning/structured'
import type { ProviderRouter } from '../providers/router'
import { independentSources, isSynthetic, readJudgements, resolveSource } from '../sources/judgements'
import { lightFor, type SourceFacts } from './light'

export const AUDIT_DIR = '.workbench/audits'
/** Bump when the prompt or the rules change, so older results are re-checked. */
export const EVIDENCE_PROMPT_VERSION = 1
const PASSAGE_CHARS = 1500

export interface AuditTarget {
  kind: 'claim' | 'concept'
  id: string
  /** The text whose statements are checked: a claim's Claim and Evidence parts, or a concept's body. */
  text: string
}
export interface AuditDeps {
  root: string
  router: ProviderRouter
  ledger: readonly LedgerEntry[]
  now?: () => Date
}

const ModelOutputSchema = z.object({
  statements: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(1000),
        citations: z.array(z.string()).default([]),
        verdict: z.enum(STATEMENT_VERDICTS),
        supporting: z.array(z.string()).default([]),
        reason: z.string().max(1000).default('')
      })
    )
    .max(40)
})

const SYSTEM = [
  'You audit whether the statements in a text are supported by the passages it cites.',
  'Split the text into verifiable statements (facts, numbers, causal claims; skip opinions and questions).',
  'For each statement return {"text","citations","verdict","supporting","reason"}.',
  'citations: the anchors written next to the statement. supporting: those anchors whose passage really supports it.',
  'verdict: supported (fully backed by a cited passage), partial (backed only in part or more weakly), unsupported (not backed), contradicted (a passage says otherwise, or the statement overstates it).',
  'Judge only from the passages given. Never add anchors that are not in the text. Output JSON {"statements":[…]}.'
].join(' ')

export const auditPath = (id: string) => `${AUDIT_DIR}/${id}.json`

/** R-AUD-03: the stored audit of a target, or null when none exists. A file that cannot be read or parsed throws instead of looking like "never audited". */
export async function readAudit(root: string, id: string): Promise<EvidenceAudit | null> {
  const text = await readOptional(join(root, auditPath(id)))
  return text === null ? null : EvidenceAuditSchema.parse(JSON.parse(text))
}

/** The stored audit as a file change, so it can be committed together with the light it decides. */
export const auditChange = (audit: EvidenceAudit) => ({ path: auditPath(audit.target_id), content: `${JSON.stringify(audit, null, 2)}\n` })

export async function writeAudit(writer: Writer, audit: EvidenceAudit): Promise<void> {
  await writer.commit([auditChange(audit)], { actor: 'system', reason: `evidence audit ${audit.target_id}` })
}

interface Prepared {
  key: string
  llmKey: string
  anchors: { raw: string; source: string; chunkId: string; status: EvidenceAudit['statements'][number]['pairs'][number]['status']; passage: string }[]
  sources: Map<string, ResolvedSource>
}

/** Everything the audit depends on, hashed. The target's own frontmatter (lights, alert, time) is deliberately not part of it. */
async function prepare(deps: AuditDeps, target: AuditTarget): Promise<Prepared> {
  const resolved = await resolveCitations(deps.root, target.text)
  const metas = await listMetas(deps.root)
  const judgements = (await readJudgements(deps.root)).items
  const sources = new Map<string, ResolvedSource>()
  const anchors: Prepared['anchors'] = []
  // The key follows the whole passage, so a change after the part the model sees still counts as a change.
  const wholeHash: string[] = []
  for (const c of resolved) {
    let passage = ''
    let whole = ''
    let status = c.status
    let full: string | null = null
    if (status === 'valid') {
      // One source whose text cannot be read now is unavailable for this audit; the other citations are still judged.
      full = await readSourcePassage(deps.root, c.source, c.chunkId).then((p) => p.text, () => null)
      if (full === null) status = 'source_missing'
    }
    if (full !== null) {
      whole = full
      // A cut passage says so: the model must not read the cut as the end of what the source says.
      passage = full.length > PASSAGE_CHARS ? `${full.slice(0, PASSAGE_CHARS)} […passage cut here]` : full
      if (!sources.has(c.source)) {
        const meta = metas.find((m) => m.source === c.source || m.aliases.includes(c.source))
        sources.set(c.source, resolveSource({ judgement: meta ? (judgements[meta.id] ?? null) : null, ledger: deps.ledger, identities: [meta?.title ?? '', c.source] }))
      }
    }
    anchors.push({ raw: c.raw, source: c.source, chunkId: c.chunkId, status, passage })
    wholeHash.push(sha256(whole).slice(0, 16))
  }
  // What the model sees. Source ratings are deliberately absent: they only matter to the local light.
  const seen = {
    v: EVIDENCE_PROMPT_VERSION,
    model: deps.router.modelOf('evidence_auditor') ?? null,
    text: target.text,
    anchors: anchors.map((a, i) => [a.raw, a.status, wholeHash[i]])
  }
  const llmKey = sha256(JSON.stringify(seen))
  const ratings = [...sources.entries()].map(([file, r]) => [file, r.tier, r.tier_by, r.doubts, r.out_of_domain, r.needs_verification])
  return { key: sha256(JSON.stringify({ llmKey, ratings })), llmKey, anchors, sources }
}

/** R-AUD-03: the version key an up-to-date audit of this target would have; cheap, calls no model. */
export async function auditKey(deps: AuditDeps, target: AuditTarget): Promise<string> {
  return (await prepare(deps, target)).key
}

function factsOf(prepared: Prepared, statements: readonly AuditStatement[]): SourceFacts {
  // Only a citation the auditor judged to support its statement counts toward independence and the like; a valid anchor that merely sits next to a claim does not.
  const validPairs = statements.flatMap((s) => s.pairs).filter((p) => p.status === 'valid' && p.supports)
  const sourceOf = (anchor: string) => prepared.sources.get(prepared.anchors.find((a) => a.raw === anchor)?.source ?? '')
  const cited = [...new Set(validPairs.map((p) => prepared.anchors.find((a) => a.raw === p.anchor)?.source).filter((s): s is string => !!s))]
  const citedResolved = cited.map((file) => ({ id: file, resolved: prepared.sources.get(file)! }))
  const independent = independentSources(citedResolved)
  const hasPrimary = citedResolved.some((c) => c.resolved.tier === 'primary')
  return {
    independent,
    primarySupport: validPairs.some((p) => p.supports && sourceOf(p.anchor)?.tier === 'primary'),
    onlySynthetic: citedResolved.length > 0 && citedResolved.every((c) => isSynthetic(c.resolved.tier)),
    doubtful: citedResolved.some((c) => c.resolved.needs_verification || c.resolved.out_of_domain || c.resolved.doubts.length > 0),
    singleNonPrimary: independent <= 1 && !hasPrimary
  }
}

/**
 * R-AUD-03: ask the evidence auditor to judge each statement against the passages it cites, then derive metrics,
 * risks and the light locally. The model decides only "does this passage support this statement"; it cannot
 * add anchors, and the light is never taken from it. Returns `unavailable` when no auditor route is configured.
 */
export async function runEvidenceAudit(deps: AuditDeps, target: AuditTarget): Promise<EvidenceAudit | 'unavailable'> {
  if (!deps.router.hasRoute('evidence_auditor')) return 'unavailable'
  const prepared = await prepare(deps, target)
  const known = new Map(prepared.anchors.map((a) => [a.raw, a]))
  const listing = prepared.anchors.map((a) => (a.status === 'valid' ? `${a.raw}\n${a.passage}` : `${a.raw}\n(passage unavailable: ${a.status})`)).join('\n\n')
  const out = await invokeJson(
    deps.router,
    'evidence_auditor',
    { systemPrompt: SYSTEM, messages: [{ role: 'user', content: `TEXT:\n${target.text}\n\nCITED PASSAGES:\n${listing || '(none)'}` }] },
    ModelOutputSchema
  )
  const statements: AuditStatement[] = out.statements.map((s) => {
    const anchors = [...new Set(s.citations.filter((c) => known.has(c)))]
    const pairs = anchors.map((anchor) => ({ anchor, status: known.get(anchor)!.status, supports: s.supporting.includes(anchor) }))
    // A statement is only "supported" if at least one valid citation really backs it.
    const backed = pairs.some((p) => p.status === 'valid' && p.supports)
    return { text: s.text, verdict: (s.verdict === 'supported' || s.verdict === 'partial') && !backed ? 'unsupported' : s.verdict, reason: s.reason, pairs }
  })
  return buildAudit(target, prepared, statements, deps.router.modelOf('evidence_auditor') ?? '', (deps.now?.() ?? new Date()).toISOString())
}

function buildAudit(target: AuditTarget, prepared: Prepared, statements: AuditStatement[], model: string, auditedAt: string): EvidenceAudit {
  const facts = factsOf(prepared, statements)
  const { light, risks, coverage, accuracy } = lightFor({ kind: target.kind, statements, facts })
  return {
    version: 1,
    target_id: target.id,
    target_kind: target.kind,
    key: prepared.key,
    llm_key: prepared.llmKey,
    audited_at: auditedAt,
    model,
    statements,
    coverage,
    accuracy,
    risks,
    light
  }
}

/**
 * R-AUD-04: when only the source ratings moved, the model's judgement of the passages still stands.
 * Rebuilds metrics, risks and the light locally from the stored statements; returns null when the model must be asked again.
 */
export async function reuseEvidenceAudit(deps: AuditDeps, target: AuditTarget, stored: EvidenceAudit): Promise<EvidenceAudit | null> {
  const prepared = await prepare(deps, target)
  if (stored.llm_key !== prepared.llmKey) return null
  return buildAudit(target, prepared, stored.statements, stored.model, stored.audited_at)
}

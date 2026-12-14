import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { ClaimCreateSchema, ClaimDraftRequestSchema, ClaimStatusSchema, ClaimUpdateSchema, type ClaimDoc, type ClaimDraft, type ClaimOutcome } from '../../shared/claims'
import { CLAIMS_DIR, readClaimFiles } from '../fs/claims'
import { parseClaimFile, splitFrontmatter, stringifyConcept, updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type Writer } from '../fs/writer'
import { parseCitations, resolveCitations } from '../ingest/citations'
import type { ProviderRouter } from '../providers/router'
import { invokeJson } from './structured'
import { rigorBasis } from '../audit/rigor'
import { slugify } from './slug'
import { z } from 'zod'

/** R-CLM-04: the document of one claim, with the hash the editor must hand back to save. */
export async function readClaim(root: string, id: string): Promise<ClaimDoc> {
  const claim = (await readClaimFiles(root)).claims.find((c) => c.id === id)
  if (!claim) throw new Error('Missing claim')
  const raw = await readFile(join(root, claim.file), 'utf-8')
  const parsed = parseClaimFile(raw)
  if (!parsed.ok || parsed.frontmatter.id !== id) throw new Error('Invalid claim')
  const fm = parsed.frontmatter
  return {
    id,
    title: fm.title,
    status: fm.status,
    related_concepts: fm.related_concepts,
    related_raw: fm.related_raw,
    evidence_light: fm.evidence_light,
    rigor_light: fm.rigor_light,
    impact_alert: fm.impact_alert,
    updated_at: fm.updated_at,
    body: parsed.body,
    hash: sha256(raw)
  }
}

const numbered = (items: string[]) => items.map((c, i) => `${i + 1}. ${c}`).join('\n')

/** R-CLM-04: the document body for a new claim. */
export function claimBody(input: { claim: string; scope: string; evidence: string[]; failure_conditions: string[] }): string {
  const claim = input.scope ? `${input.claim}\n\nScope: ${input.scope}` : input.claim
  return `## Claim\n\n${claim}\n\n## Evidence\n\n${input.evidence.map((e) => `- ${e}`).join('\n')}\n\n## Failure conditions\n\n${numbered(input.failure_conditions)}\n\n## Pending challenges\n\n`
}

async function uniqueClaimPath(root: string, title: string): Promise<string> {
  const taken = new Set((await readClaimFiles(root)).claims.map((c) => c.file))
  const base = slugify(title) || 'claim'
  let path = `${CLAIMS_DIR}/${base}.md`
  for (let n = 2; taken.has(path); n++) path = `${CLAIMS_DIR}/${base}-${n}.md`
  return path
}

/**
 * R-CLM-04: create a claim from what the person confirmed. It always starts as a hypothesis with pending
 * evidence and untested rigor, whatever the input says; unknown fields are refused.
 */
export async function createClaim(root: string, writer: Writer, input: unknown, now: () => Date = () => new Date()): Promise<{ id: string; file: string } | 'invalid'> {
  const parsed = ClaimCreateSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const c = parsed.data
  const id = `cl_${ulid()}`
  const content = stringifyConcept(
    {
      id,
      title: c.title,
      status: 'hypothesis',
      related_concepts: c.related_concepts,
      related_raw: c.related_raw.map((v) => v.trim()).filter(Boolean),
      evidence_light: 'pending',
      rigor_light: 'untested',
      impact_alert: false,
      updated_at: now().toISOString()
    },
    claimBody(c)
  )
  // Two creates with the same title can pick the same free name; the loser takes the next one.
  for (let attempt = 1; ; attempt++) {
    const file = await uniqueClaimPath(root, c.title)
    try {
      await writer.commit([{ path: file, content, expected: null }], { actor: 'user', reason: 'create claim' })
      return { id, file }
    } catch (e) {
      if (!(e instanceof VersionConflict) || attempt >= 5) throw e
    }
  }
}

async function locate(root: string, id: string) {
  const claim = (await readClaimFiles(root)).claims.find((c) => c.id === id)
  return claim?.file ?? null
}

/** R-CLM-04: save edited words. Status, lights and the impact alert are never touched here. */
export async function updateClaim(root: string, writer: Writer, input: unknown, now: () => Date = () => new Date()): Promise<ClaimOutcome> {
  const parsed = ClaimUpdateSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const u = parsed.data
  const file = await locate(root, u.id)
  if (!file) return 'conflict'
  try {
    const current = await readFile(join(root, file), 'utf-8')
    if (sha256(current) !== u.hash) return 'conflict'
    // R-AUD-06: a rigor check belongs to the claim and failure conditions it was run against; changing them sends it back to untested.
    const before = parseClaimFile(current)
    const basis = before.ok ? (before.frontmatter as Record<string, unknown>)['rigor_basis'] : undefined
    const reset = before.ok && before.frontmatter.rigor_light !== 'untested' && typeof basis === 'string' && basis !== rigorBasis(u.body)
    const updated = updateFrontmatter(current, {
      title: u.title,
      related_concepts: u.related_concepts,
      related_raw: u.related_raw.map((v) => v.trim()).filter(Boolean),
      updated_at: now().toISOString(),
      ...(reset ? { rigor_light: 'untested' } : {})
    })
    const content = updated.slice(0, updated.length - splitFrontmatter(updated).body.length) + u.body
    await writer.commit([{ path: file, content, expected: u.hash }], { actor: 'user', reason: 'edit claim' })
    return 'ok'
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
}

/** R-CLM-04: the only place a claim's status changes, reached only from a person's action. */
export async function setClaimStatus(root: string, writer: Writer, input: unknown, now: () => Date = () => new Date()): Promise<ClaimOutcome> {
  const parsed = ClaimStatusSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const file = await locate(root, parsed.data.id)
  if (!file) return 'conflict'
  try {
    const current = await readFile(join(root, file), 'utf-8')
    if (sha256(current) !== parsed.data.hash) return 'conflict'
    const content = updateFrontmatter(current, { status: parsed.data.status, updated_at: now().toISOString() })
    await writer.commit([{ path: file, content, expected: parsed.data.hash }], { actor: 'user', reason: `claim status ${parsed.data.status}` })
    return 'ok'
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
}

const DraftOutputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  claim: z.string().trim().min(1).max(4000),
  scope: z.string().trim().max(2000).default(''),
  failure_conditions: z.array(z.string().trim().min(1).max(1000)).max(8).default([])
})

const DRAFT_SYSTEM = [
  'You help a learner turn a passage or an answer into ONE falsifiable claim.',
  'Return JSON {"title","claim","scope","failure_conditions"}.',
  'title: a short noun phrase. claim: one sentence that could be shown wrong. scope: where it holds (conditions, populations, limits).',
  'failure_conditions: 1-4 concrete observations that would show the claim is wrong.',
  'Use only the text you are given. Do not add facts, numbers, sources or citations. The learner will edit everything and decides what to keep.'
].join(' ')

/**
 * R-CLM-05: propose wording for a claim. Nothing is written. The model never supplies evidence:
 * citations are taken from the given text and must resolve to an indexed, unchanged source.
 */
export async function draftClaim(root: string, router: ProviderRouter, input: unknown): Promise<ClaimDraft> {
  const req = ClaimDraftRequestSchema.parse(input)
  const out = await invokeJson(router, 'wiki_compiler', { systemPrompt: DRAFT_SYSTEM, messages: [{ role: 'user', content: `Origin: ${req.origin}\n\n${req.text}` }] }, DraftOutputSchema)
  const resolved = await resolveCitations(root, req.text)
  const valid = resolved.filter((c) => c.status === 'valid')
  const anchors = parseCitations(req.text)
  return {
    title: out.title,
    claim: out.claim,
    scope: out.scope,
    failure_conditions: out.failure_conditions,
    evidence: valid.map((c) => c.raw),
    related_raw: [...new Set(valid.map((c) => c.source))],
    unresolved: anchors.filter((a) => !valid.some((c) => c.raw === a.raw)).map((a) => a.raw)
  }
}

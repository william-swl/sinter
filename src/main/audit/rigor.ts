import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { sha256 } from '../fs/internal-writes'
import { readOptional } from '../fs/read'
import { claimSections, readClaimFiles } from '../fs/claims'
import { parseClaimFile, splitFrontmatter, updateFrontmatter } from '../fs/frontmatter'
import { VersionConflict, type Writer } from '../fs/writer'
import { invokeJson } from '../learning/structured'
import { toTaskProblem } from '../learning/problems'
import type { Logger } from '../observability/logger'
import type { TaskProblem } from '../../shared/workspace'
import type { QueueStore } from '../learning/queue-store'
import type { ProviderRouter } from '../providers/router'

export { CHALLENGE_KINDS, challengeLine, parseChallenges, type Challenge, type ChallengeKind, type ChallengeState } from '../../shared/challenges'
import { CHALLENGE_KINDS, CHALLENGE_LINE, challengeLine, parseChallenges, type Challenge, type ChallengeKind, type ChallengeState } from '../../shared/challenges'

/** R-AUD-06: a challenge's id is derived from its kind and text, so the same challenge is never added twice. */
export const challengeId = (kind: ChallengeKind, text: string) => `ch_${sha256(`${kind}\n${text.trim()}`).slice(0, 8)}`

/** R-AUD-06: rewrite one `##` section of a claim body, keeping everything else byte for byte. */
export function replaceSection(body: string, name: string, content: string): string {
  const lines = body.split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${name}`)
  if (start < 0) return `${body.replace(/\n*$/, '\n')}\n## ${name}\n\n${content}\n`
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l))
  if (end < 0) end = lines.length
  return [...lines.slice(0, start + 1), '', content, ...(end < lines.length ? [''] : []), ...lines.slice(end)].join('\n')
}

/** R-AUD-06: only the claim and its failure conditions count as "the claim" for deciding that a check is out of date. */
export const rigorBasis = (body: string) => {
  const s = claimSections(body)
  return sha256(`${s.Claim}\n\u0000\n${s['Failure conditions']}`).slice(0, 16)
}

export type RigorBlock = 'no_route' | 'family_missing' | 'compiler_family_unknown' | 'same_family'

/** R-AUD-06: the rigor check must use a declared family that differs from the compiler's declared family. */
export function rigorGate(router: Pick<ProviderRouter, 'hasRoute' | 'family'>): { ok: true } | { ok: false; reason: RigorBlock } {
  if (!router.hasRoute('adversarial_auditor')) return { ok: false, reason: 'no_route' }
  const family = router.family('adversarial_auditor')?.trim().toLowerCase()
  if (!family) return { ok: false, reason: 'family_missing' }
  const compiler = router.family('wiki_compiler')?.trim().toLowerCase()
  if (!compiler) return { ok: false, reason: 'compiler_family_unknown' }
  if (family === compiler) return { ok: false, reason: 'same_family' }
  return { ok: true }
}

const OutputSchema = z.object({ challenges: z.array(z.object({ kind: z.enum(CHALLENGE_KINDS), text: z.string().transform((s) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim()).pipe(z.string().min(1).max(600)) })).max(8) })
const SYSTEM = [
  'You are an adversarial reviewer of ONE claim. Do not decide whether it is true.',
  'Look for: hidden_variable (an unmeasured factor that could explain the result), alternative (a rival explanation),',
  'counterexample (a case that would break it), critical_value (the threshold at which it would fail), blind_spot (what the claim cannot see: cover the four combinations of present/absent for cause and effect).',
  'Return JSON {"challenges":[{"kind","text"}]} with at most 8 items, each specific and checkable. Use only the text given; do not invent sources or numbers.'
].join(' ')

export type RigorOutcome = 'done' | 'blocked' | 'evidence_warning' | 'discarded' | 'failed' | 'missing'
export interface RigorResult {
  outcome: RigorOutcome
  block?: RigorBlock
  added?: number
  /** Why a failed run failed, for the renderer to localize. */
  problem?: TaskProblem
}

/**
 * R-AUD-06: run the adversarial check by hand. It appends new challenges to the end of the claim, moves the
 * rigor light to `challenged`, and never touches the status. A yellow or red evidence light asks for a go-ahead first.
 */
export async function runRigor(
  deps: { root: string; writer: Writer; router: ProviderRouter | null; now?: () => Date; logger?: Logger },
  id: string,
  options: { confirmEvidence?: boolean } = {}
): Promise<RigorResult> {
  const claim = (await readClaimFiles(deps.root)).claims.find((c) => c.id === id)
  if (!claim) return { outcome: 'missing' }
  if (!deps.router) return { outcome: 'blocked', block: 'no_route' }
  const gate = rigorGate(deps.router)
  if (!gate.ok) return { outcome: 'blocked', block: gate.reason }
  if ((claim.evidence_light === 'yellow' || claim.evidence_light === 'red') && !options.confirmEvidence) return { outcome: 'evidence_warning' }
  // Deleted since it was listed: there is nothing to check.
  const startRaw = await readOptional(join(deps.root, claim.file))
  if (startRaw === null) return { outcome: 'missing' }
  const startHash = sha256(startRaw)
  const sections = claimSections(claim.body)
  let out
  try {
    out = await invokeJson(
      deps.router,
      'adversarial_auditor',
      { systemPrompt: SYSTEM, messages: [{ role: 'user', content: `CLAIM:\n${sections.Claim}\n\nEVIDENCE:\n${sections.Evidence || '(none)'}\n\nFAILURE CONDITIONS:\n${sections['Failure conditions'] || '(none)'}` }] },
      OutputSchema
    )
  } catch (e) {
    deps.logger?.log('error.caught', { where: 'audit.rigor', id, error: e as Error })
    return { outcome: 'failed', problem: toTaskProblem(e) }
  }
  const current = await readOptional(join(deps.root, claim.file))
  if (current === null || sha256(current) !== startHash) return { outcome: 'discarded' }
  const parsed = parseClaimFile(current)
  if (!parsed.ok) return { outcome: 'discarded' }
  const existing = parseChallenges(claimSections(parsed.body)['Pending challenges'])
  const known = new Set(existing.map((c) => c.id))
  const fresh = out.challenges.map((c) => ({ ...c, id: challengeId(c.kind, c.text), state: 'open' as const, note: '' })).filter((c, i, all) => !known.has(c.id) && all.findIndex((x) => x.id === c.id) === i)
  const sectionText = claimSections(parsed.body)['Pending challenges']
  const lines = [...(sectionText ? [sectionText] : []), ...fresh.map(challengeLine)].join('\n')
  const body = replaceSection(parsed.body, 'Pending challenges', lines)
  const hasOpen = [...existing, ...fresh].some((c) => c.state === 'open')
  let content = updateFrontmatter(current, { rigor_light: hasOpen ? 'challenged' : parsed.frontmatter.rigor_light, rigor_basis: rigorBasis(parsed.body) })
  content = content.slice(0, content.length - splitFrontmatter(content).body.length) + body
  try {
    await deps.writer.commit([{ path: claim.file, content, expected: startHash }], { actor: 'system', reason: 'rigor check' })
  } catch (e) {
    if (e instanceof VersionConflict) return { outcome: 'discarded' }
    throw e
  }
  return { outcome: 'done', added: fresh.length }
}

export type ChallengeAction = 'question' | 'archive' | 'ignore' | 'reopen'
export const ChallengeActionSchema = z
  .object({ id: z.string().regex(/^cl_[0-9A-Za-z]+$/), hash: z.string(), challenge_id: z.string().regex(/^ch_[0-9a-f]{8}$/), action: z.enum(['question', 'archive', 'ignore', 'reopen']), note: z.string().max(500).optional() })
  .strict()

/**
 * R-AUD-06: the person's decision on one challenge. Turning it into a question queues it once, linked back
 * to the claim; archiving may carry a short rebuttal; ignoring just closes it, and both ignored and archived challenges can be reopened.
 */
export async function handleChallenge(
  deps: { root: string; writer: Writer; queue: Pick<QueueStore, 'add' | 'all'>; logger?: Logger },
  input: unknown
): Promise<'ok' | 'conflict' | 'invalid'> {
  const parsed = ChallengeActionSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const a = parsed.data
  const claim = (await readClaimFiles(deps.root)).claims.find((c) => c.id === a.id)
  if (!claim) return 'conflict'
  const current = await readOptional(join(deps.root, claim.file))
  if (current === null || sha256(current) !== a.hash) return 'conflict'
  const file = parseClaimFile(current)
  if (!file.ok) return 'conflict'
  const challenges = parseChallenges(claimSections(file.body)['Pending challenges'])
  const target = challenges.find((c) => c.id === a.challenge_id)
  if (!target) return 'invalid'
  // A challenge marked as queued while no question in the queue stands for it (the add failed and the rollback did too) can be reopened.
  const orphaned = target.state === 'queued' && !deps.queue.all().some((q) => q.challenge_id === target.id)
  if (a.action === 'reopen' && target.state !== 'ignored' && target.state !== 'archived' && !orphaned) return 'invalid'
  // Only an open challenge can be decided; one already sent to the queue (or settled) is not queued, archived or ignored a second time.
  if (a.action !== 'reopen' && target.state !== 'open') return 'invalid'
  const state: ChallengeState = a.action === 'question' ? 'queued' : a.action === 'archive' ? 'archived' : a.action === 'reopen' ? 'open' : 'ignored'
  const next = challenges.map((c) => (c.id === target.id ? { ...c, state, note: a.action === 'archive' ? (a.note ?? '').trim() : c.note } : c))
  // The claim is marked first: a lost race then leaves nothing in the queue, instead of a question with no challenge behind it.
  const outcome = await writeChallenges(deps.writer, claim.file, current, file.body, next)
  if (outcome !== 'ok' || a.action !== 'question') return outcome
  try {
    await deps.queue.add({
      question: target.text,
      source: 'claim_challenge',
      source_ref: { type: 'claim', id_or_url: claim.id, excerpt: '' },
      // Filed under the concept the claim is about, so the question lands where the claim lives.
      ...(claim.related_concepts?.[0] ? { parent_concept_id: claim.related_concepts[0] } : {}),
      challenge_id: target.id,
      impact: target.kind === 'critical_value' || target.kind === 'counterexample' ? 'high' : 'medium',
      conflict_flag: false
    })
  } catch (e) {
    // The question never reached the queue: put the challenge back to open so it can be tried again.
    // The file may move on while this is happening, so it is read again and tried a few times; a last failure is logged.
    let restored = false
    for (let attempt = 0; attempt < 3 && !restored; attempt++) {
      try {
        const now = await readFile(join(deps.root, claim.file), 'utf-8')
        const parsedNow = parseClaimFile(now)
        if (!parsedNow.ok) break
        const reopened = parseChallenges(claimSections(parsedNow.body)['Pending challenges']).map((c) => (c.id === target.id ? { ...c, state: 'open' as const } : c))
        restored = (await writeChallenges(deps.writer, claim.file, now, parsedNow.body, reopened)) === 'ok'
      } catch {
        // The claim file is gone or cannot be read: there is nothing to put back, and the error that matters is the queue's.
        break
      }
    }
    if (!restored) deps.logger?.log('error.caught', { where: 'audit.rigor.rollback', id: claim.id, challenge: target.id, error: e as Error })
    throw e
  }
  return 'ok'
}

async function writeChallenges(writer: Writer, path: string, current: string, body: string, challenges: Challenge[]): Promise<'ok' | 'conflict'> {
  const section = claimSections(body)['Pending challenges']
  const others = section.split('\n').filter((l) => l.trim() && !CHALLENGE_LINE.test(l.trim()))
  const newBody = replaceSection(body, 'Pending challenges', [...others, ...challenges.map(challengeLine)].join('\n'))
  const updated = challenges.some(c => c.state === 'open') ? updateFrontmatter(current, { rigor_light: 'challenged' }) : current
  const content = updated.slice(0, updated.length - splitFrontmatter(updated).body.length) + newBody
  try {
    await writer.commit([{ path, content, expected: sha256(current) }], { actor: 'user', reason: 'handle challenge' })
    return 'ok'
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
}

/** R-AUD-06: only a person marks a claim's rigor check as finished, and only when no challenge is still open. */
export async function markRigorVerified(deps: { root: string; writer: Writer; now?: () => Date }, input: { id: string; hash: string }): Promise<'ok' | 'conflict' | 'open_challenges' | 'no_challenges' | 'invalid'> {
  if (!/^cl_[0-9A-Za-z]+$/.test(input.id)) return 'invalid'
  const claim = (await readClaimFiles(deps.root)).claims.find((c) => c.id === input.id)
  if (!claim) return 'conflict'
  const current = await readOptional(join(deps.root, claim.file))
  if (current === null || sha256(current) !== input.hash) return 'conflict'
  const file = parseClaimFile(current)
  if (!file.ok) return 'conflict'
  const challenges = parseChallenges(claimSections(file.body)['Pending challenges'])
  if (challenges.length === 0) return 'no_challenges'
  if (challenges.some((c) => c.state === 'open')) return 'open_challenges'
  try {
    await deps.writer.commit([{ path: claim.file, content: updateFrontmatter(current, { rigor_light: 'verified', rigor_basis: rigorBasis(file.body) }), expected: input.hash }], { actor: 'user', reason: 'rigor verified' })
    return 'ok'
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
}

import { readFile } from 'node:fs/promises'
import { readOptional } from '../fs/read'
import { join } from 'node:path'
import {
  JudgementFileSchema,
  JudgementSchema,
  type Doubt,
  type Judgement,
  type JudgementFile,
  type LedgerEntry,
  type ResolvedSource,
  type Tier
} from '../../shared/sources'
import type { Writer } from '../fs/writer'
import { matchLedger } from './ledger'

export const JUDGEMENTS_FILE = '.workbench/source_judgements.json'

/** R-SRC-02: stored per project, keyed by cache id so a rebuilt cache or a renamed file keeps the user's judgement. */
export async function readJudgements(root: string): Promise<JudgementFile> {
  return (await readJudgementsChecked(root)).file
}

/** A missing file is normal; an unreadable or invalid one is reported as `problem` so the panel can say so instead of showing an empty judgement. */
export async function readJudgementsChecked(root: string): Promise<{ file: JudgementFile; problem: boolean }> {
  try {
    return { file: JudgementFileSchema.parse(JSON.parse(await readFile(join(root, JUDGEMENTS_FILE), 'utf-8'))), problem: false }
  } catch (e) {
    return { file: JudgementFileSchema.parse({}), problem: (e as NodeJS.ErrnoException).code !== 'ENOENT' }
  }
}

export interface JudgementPatch {
  tier?: Tier | null
  domain?: string | null
  out_of_domain?: boolean
  doubts?: Doubt[]
  note?: string
  origin_url?: string | null
  via_report?: string | null
  inferred_tier?: Tier | null
}

const isEmpty = (j: Judgement) =>
  j.tier === null && j.inferred_tier === null && j.domain === null && !j.out_of_domain && j.doubts.length === 0 && j.note === '' && j.origin_url === null && j.via_report === null

/** R-SRC-02: merge a patch into one source's judgement; an all-default judgement is removed. */
export function patchJudgement(writer: Writer, root: string, key: string, patch: JudgementPatch, now: () => Date = () => new Date()): Promise<Judgement | null> {
  // Read-modify-write runs one at a time per project: two patches finishing together (parallel fetches) would otherwise each start from the same file and lose one change.
  return serially(root, () => applyPatch(writer, root, key, patch, now))
}

/** The judgement of a source that was deleted goes with it, in the same one-at-a-time order as every other change to the file. */
export function forgetJudgement(writer: Writer, root: string, key: string): Promise<void> {
  return serially(root, async () => {
    const text = await readOptional(join(root, JUDGEMENTS_FILE))
    if (text === null) return
    const file = JudgementFileSchema.parse(JSON.parse(text))
    if (!file.items[key]) return
    const items = { ...file.items }
    delete items[key]
    await writer.commit([{ path: JUDGEMENTS_FILE, content: `${JSON.stringify({ version: 1, items }, null, 2)}\n` }], { actor: 'user', reason: `forget judgement ${key}` })
  })
}

function serially<T>(root: string, job: () => Promise<T>): Promise<T> {
  const run = (patchChains.get(root) ?? Promise.resolve()).then(job, job)
  patchChains.set(root, run.then(() => undefined, () => undefined))
  return run
}

const patchChains = new Map<string, Promise<void>>()

async function applyPatch(writer: Writer, root: string, key: string, patch: JudgementPatch, now: () => Date): Promise<Judgement | null> {
  // Reading for a write is strict: a damaged file is not an empty one, or this patch would overwrite every other judgement.
  const text = await readOptional(join(root, JUDGEMENTS_FILE))
  const file = JudgementFileSchema.parse(text === null ? {} : JSON.parse(text))
  const base = file.items[key] ?? JudgementSchema.parse({ updated_at: now().toISOString() })
  const next = JudgementSchema.parse({ ...base, ...patch, updated_at: now().toISOString() })
  const items = { ...file.items }
  if (isEmpty(next)) delete items[key]
  else items[key] = next
  await writer.commit([{ path: JUDGEMENTS_FILE, content: `${JSON.stringify({ version: 1, items }, null, 2)}\n` }], { actor: 'user', reason: `source judgement ${key}` })
  return items[key] ?? null
}

/**
 * R-SRC-02: tier priority is this paper's manual choice, then the global ledger, then a model guess.
 * A source nobody has decided on stays unverified instead of being assumed trustworthy.
 */
export function resolveSource(input: { judgement: Judgement | null; ledger: readonly LedgerEntry[]; identities: readonly string[] }): ResolvedSource {
  const { judgement, ledger } = input
  const identities = [judgement?.origin_url, ...input.identities].filter((x): x is string => !!x)
  let entry: LedgerEntry | null = null
  for (const id of identities) {
    entry = matchLedger(ledger, id)
    if (entry) break
  }
  let tier: Tier | null = null
  let tier_by: ResolvedSource['tier_by'] = 'none'
  if (judgement?.tier) [tier, tier_by] = [judgement.tier, 'manual']
  else if (entry) [tier, tier_by] = [entry.tier, 'ledger']
  else if (judgement?.inferred_tier) [tier, tier_by] = [judgement.inferred_tier, 'model']
  const authorized = entry?.domains ?? []
  const outByLedger = !!judgement?.domain && authorized.length > 0 && !authorized.some((d) => d.toLowerCase() === judgement.domain!.toLowerCase())
  return {
    tier,
    tier_by,
    needs_verification: tier === null,
    out_of_domain: !!judgement?.out_of_domain || outByLedger,
    doubts: judgement?.doubts ?? [],
    note: judgement?.note ?? '',
    ledger_match: entry?.match ?? null,
    judgement
  }
}

export const isSynthetic = (tier: Tier | null): boolean => tier === 'synthetic_research' || tier === 'synthetic_dialogue'

/**
 * R-SRC-03: how many independent sources a set of cited files amounts to. AI reports and chats never count,
 * and pages that come from the same site (an article and its mirror, a report's quote of it) count once.
 */
export function independentSources(items: readonly { id: string; resolved: Pick<ResolvedSource, 'tier' | 'judgement'> }[]): number {
  const keys = new Set<string>()
  for (const { id, resolved } of items) {
    if (isSynthetic(resolved.tier)) continue
    let key = id
    try {
      if (resolved.judgement?.origin_url) key = new URL(resolved.judgement.origin_url).hostname.replace(/^www\./, '')
    } catch {
      // keep the content id
    }
    keys.add(key)
  }
  return keys.size
}

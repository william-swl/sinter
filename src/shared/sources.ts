import { z } from 'zod'

/** R-SRC-01: how much weight a source can carry as evidence. */
/** Most links one fetch request may carry. */
export const MAX_LINKS_PER_FETCH = 20
/** R-SRC-05: the largest page or file a link fetch (or the browser's document ingest) will take: 15 MiB. */
export const MAX_LINK_BYTES = 15 * 1024 * 1024

export const TIERS = ['primary', 'secondary', 'tertiary', 'synthetic_research', 'synthetic_dialogue'] as const
export const TierSchema = z.enum(TIERS)
export type Tier = z.infer<typeof TierSchema>

export const LedgerEntrySchema = z.object({
  /** A domain (`nature.com`) or a name fragment (`Deep Research`). */
  match: z.string().trim().min(1),
  tier: TierSchema,
  /** Fields the source is authorized to speak on; empty means any. */
  domains: z.array(z.string().trim().min(1)).default([])
})
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>
export const LedgerFileSchema = z.object({ sources: z.array(LedgerEntrySchema).default([]) })

/** Why the ledger on screen is not the file on disk. */
export interface LedgerProblem {
  line: number | null
  message: string
}
export interface LedgerState {
  entries: LedgerEntry[]
  /** Set while the file on disk is invalid; `entries` then holds the last valid ledger. */
  problem: LedgerProblem | null
  path: string
}

export const DOUBTS = ['data_missing', 'conflict_of_interest', 'hint_only'] as const
export const DoubtSchema = z.enum(DOUBTS)
export type Doubt = z.infer<typeof DoubtSchema>

/** R-SRC-02: what the user said about one source (per project, never shared). */
export const JudgementSchema = z.object({
  /** Manual tier; wins over the ledger and over any model guess. */
  tier: TierSchema.nullable().default(null),
  /** Model guess, used only when nothing else decides. */
  inferred_tier: TierSchema.nullable().default(null),
  /** The field this source is about, compared with the ledger's authorized domains. */
  domain: z.string().trim().min(1).nullable().default(null),
  out_of_domain: z.boolean().default(false),
  doubts: z.array(DoubtSchema).default([]),
  note: z.string().max(500).default(''),
  /** Where the source came from, when known; the ledger matches against it. */
  origin_url: z.string().nullable().default(null),
  /** The imported report this source was reached from (R-SRC-05). */
  via_report: z.string().nullable().default(null),
  updated_at: z.string()
})
export type Judgement = z.infer<typeof JudgementSchema>
export const JudgementFileSchema = z.object({ version: z.literal(1).default(1), items: z.record(z.string(), JudgementSchema).default({}) })
export type JudgementFile = z.infer<typeof JudgementFileSchema>

export type TierSource = 'manual' | 'ledger' | 'model' | 'none'
export interface ResolvedSource {
  tier: Tier | null
  tier_by: TierSource
  /** No manual, ledger or model decision: the source still has to be checked. */
  needs_verification: boolean
  out_of_domain: boolean
  doubts: Doubt[]
  note: string
  /** The ledger entry that matched, if any. */
  ledger_match: string | null
  judgement: Judgement | null
}

/** R-SRC-04: a link found in an imported report. */
export interface LinkPlace {
  type: 'paragraph' | 'footnote' | 'reference'
  /** 1-based paragraph number, footnote label or reference number. */
  index: string
}
export interface LinkCandidate {
  url: string
  kind: 'web' | 'pdf'
  places: LinkPlace[]
  /** Where a cross-site redirect came from, for candidates created while fetching. */
  redirected_from?: string
}

export type LinkState = 'queued' | 'fetching' | 'done' | 'failed' | 'login_required' | 'cross_site' | 'cancelled'
export interface LinkResult {
  url: string
  state: LinkState
  /** raw/ path of the saved file when `done`. */
  saved?: string
  /** HTTP status or a short machine reason when not done. */
  detail?: string
  /** New candidate created by a cross-site redirect. */
  candidate?: string
}

export const JudgementPatchSchema = z
  .object({
    tier: TierSchema.nullable(),
    domain: z.string().trim().min(1).max(80).nullable(),
    out_of_domain: z.boolean(),
    doubts: z.array(DoubtSchema).max(DOUBTS.length),
    note: z.string().max(500)
  })
  .partial()
  .strict()
export type JudgementPatchInput = z.infer<typeof JudgementPatchSchema>

/** What the source panel needs about one raw file (R-SRC-02). */
export interface SourceInfo {
  file: string
  resolved: ResolvedSource
  /** The ledger in force; the panel shows which entry matched. */
  ledgerProblem: LedgerProblem | null
  /** The per-project judgement file exists but cannot be read; shown instead of silently starting empty. */
  judgementsProblem: boolean
}

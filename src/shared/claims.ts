import { z } from 'zod'
import { CLAIM_STATUSES, type ClaimStatus, type EvidenceLight, type RigorLight } from './schema'

const lines = (max: number) => z.array(z.string().trim().min(1).max(1000)).max(max)

/** R-CLM-04: what a person confirms before a claim exists. The status is always `hypothesis` at birth. */
export const ClaimCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    claim: z.string().trim().min(1).max(4000),
    scope: z.string().trim().max(2000).default(''),
    evidence: lines(50).default([]),
    /** Only conditions the person ticked; the draft's other suggestions never arrive here. */
    failure_conditions: lines(20).default([]),
    related_concepts: z.array(z.string().max(80)).max(50).default([]),
    related_raw: z.array(z.string().max(300)).max(50).default([])
  })
  .strict()
export type ClaimCreateInput = z.input<typeof ClaimCreateSchema>

/** R-CLM-04: editing the words. Status and lights are deliberately not fields of this schema. */
export const ClaimUpdateSchema = z
  .object({
    id: z.string().regex(/^cl_[0-9A-Za-z]+$/),
    hash: z.string(),
    title: z.string().trim().min(1).max(200),
    body: z.string().max(100_000),
    related_concepts: z.array(z.string().max(80)).max(50),
    related_raw: z.array(z.string().max(300)).max(50)
  })
  .strict()
export type ClaimUpdateInput = z.infer<typeof ClaimUpdateSchema>

export const ClaimStatusSchema = z.object({ id: z.string().regex(/^cl_[0-9A-Za-z]+$/), hash: z.string(), status: z.enum(CLAIM_STATUSES) }).strict()
export type ClaimStatusInput = z.infer<typeof ClaimStatusSchema>

export interface ClaimDoc {
  id: string
  title: string
  status: ClaimStatus
  related_concepts: string[]
  related_raw: string[]
  evidence_light: EvidenceLight
  rigor_light: RigorLight
  impact_alert: boolean
  updated_at: string
  body: string
  hash: string
}
export type ClaimOutcome = 'ok' | 'conflict' | 'invalid'

export const DRAFT_ORIGINS = ['selection', 'question', 'command', 'reply'] as const
export const ClaimDraftRequestSchema = z.object({ origin: z.enum(DRAFT_ORIGINS), text: z.string().trim().min(1).max(8000) }).strict()
export type ClaimDraftRequest = z.infer<typeof ClaimDraftRequestSchema>

/** R-CLM-05: a suggestion, never a claim. Evidence comes from the text's own valid citations, not from the model. */
export interface ClaimDraft {
  title: string
  claim: string
  scope: string
  /** Model suggestions; none is ticked until the person ticks it. */
  failure_conditions: string[]
  /** Anchors found in the given text that resolve to an indexed, unchanged source. */
  evidence: string[]
  related_raw: string[]
  /** Anchors in the text that no longer resolve; shown so nothing is silently dropped. */
  unresolved: string[]
}

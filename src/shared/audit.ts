import { z } from 'zod'
import { EVIDENCE_LIGHTS } from './schema'

export const STATEMENT_VERDICTS = ['supported', 'partial', 'unsupported', 'contradicted'] as const
export type StatementVerdict = (typeof STATEMENT_VERDICTS)[number]

/** Why a light is not green; the interface shows each as words (R-AUD-02). */
export const RISKS = [
  'contradicted',
  'fabricated_anchor',
  'unsupported',
  'stale_source',
  'doubtful_source',
  'single_chain',
  'synthetic_only',
  'no_primary',
  'uncited'
] as const
export type Risk = (typeof RISKS)[number]

export const AuditPairSchema = z.object({
  anchor: z.string(),
  /** Result of the local citation check (R-ING-14). */
  status: z.enum(['valid', 'source_missing', 'chunk_missing', 'fingerprint_changed', 'source_changed']),
  supports: z.boolean()
})
export const AuditStatementSchema = z.object({
  text: z.string(),
  verdict: z.enum(STATEMENT_VERDICTS),
  reason: z.string(),
  pairs: z.array(AuditPairSchema)
})
export type AuditStatement = z.infer<typeof AuditStatementSchema>

/** R-AUD-03: the stored detail of one evidence audit, valid only for the content version in `key`. */
export const EvidenceAuditSchema = z.object({
  version: z.literal(1),
  target_id: z.string(),
  target_kind: z.enum(['claim', 'concept']),
  /** Hash of everything the audit depended on; a different key means the result is out of date. */
  key: z.string(),
  /** Hash of only what the model saw; while it matches, the model's statements are reused and the rest is recomputed locally. */
  llm_key: z.string(),
  audited_at: z.string(),
  model: z.string(),
  statements: z.array(AuditStatementSchema),
  coverage: z.number().nullable(),
  accuracy: z.number().nullable(),
  risks: z.array(z.enum(RISKS)),
  light: z.enum(EVIDENCE_LIGHTS)
})
export type EvidenceAudit = z.infer<typeof EvidenceAuditSchema>

export type AuditOutcome = 'done' | 'unavailable' | 'unchanged' | 'discarded' | 'failed'

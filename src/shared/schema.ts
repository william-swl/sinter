import { z } from 'zod'

// ── Concepts (R-FS-04) ──────────────────────────────────────────────────────

export const CONCEPT_STATUSES = ['blind_spot', 'exploring', 'mastered', 'needs_review'] as const
export type ConceptStatus = (typeof CONCEPT_STATUSES)[number]

/** R-FW-01: what a node is in the domain framework; a file without `role` is a plain concept. */
export const CONCEPT_ROLES = ['pillar', 'topic', 'concept'] as const
export type ConceptRole = (typeof CONCEPT_ROLES)[number]
/** R-FW-01: `uncovered` is a gap the field knows but no source covers; `partial` and `covered` follow the sources. */
export const CONCEPT_COVERAGES = ['uncovered', 'partial', 'covered'] as const
export type ConceptCoverage = (typeof CONCEPT_COVERAGES)[number]

export const ConceptFrontmatterSchema = z.looseObject({
  id: z.string().min(1, 'must be a non-empty string'),
  title: z.string().min(1, 'must be a non-empty string'),
  parent_id: z.string().min(1, 'must be "root" or a concept id'),
  status: z.enum(CONCEPT_STATUSES, {
    error: (issue) => `must be one of ${CONCEPT_STATUSES.join(' | ')}, got ${JSON.stringify(issue.input)}`
  }),
  related_raw: z.array(z.string()).default([]),
  role: z.enum(CONCEPT_ROLES).optional(),
  /** Concept ids to learn first. */
  prereqs: z.array(z.string()).optional(),
  coverage: z.enum(CONCEPT_COVERAGES).optional(),
  /** Set when a person changed the node's structure; the framework update leaves a locked node's structure alone (R-FW-05). */
  locked: z.boolean().optional(),
  updated_at: z.string('must be an ISO 8601 string')
})
export type ConceptFrontmatter = z.infer<typeof ConceptFrontmatterSchema>

/** R-CLM-01: only a person moves a claim between these (never a light, an alert or a suggestion). */
export const CLAIM_STATUSES = ['hypothesis', 'contested', 'supported_conditional', 'falsified'] as const
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]
export const EVIDENCE_LIGHTS = ['pending', 'green', 'yellow', 'red'] as const
export type EvidenceLight = (typeof EVIDENCE_LIGHTS)[number]
/** `untested` = never run, `challenged` = challenges await you, `verified` = you finished handling them. */
export const RIGOR_LIGHTS = ['untested', 'challenged', 'verified'] as const
export type RigorLight = (typeof RIGOR_LIGHTS)[number]

export const ClaimFrontmatterSchema = z.looseObject({
  id: z.string().regex(/^cl_[0-9A-Za-z]+$/, 'must look like cl_<id>'),
  title: z.string().min(1, 'must be a non-empty string'),
  status: z.enum(CLAIM_STATUSES, { error: (issue) => `must be one of ${CLAIM_STATUSES.join(' | ')}, got ${JSON.stringify(issue.input)}` }),
  related_concepts: z.array(z.string()).default([]),
  related_raw: z.array(z.string()).default([]),
  evidence_light: z.enum(EVIDENCE_LIGHTS).default('pending'),
  rigor_light: z.enum(RIGOR_LIGHTS).default('untested'),
  impact_alert: z.boolean().default(false),
  updated_at: z.string('must be an ISO 8601 string')
})
export type ClaimFrontmatter = z.infer<typeof ClaimFrontmatterSchema>

export const ROOT_PARENT = 'root'

// ── Config (R-FS-10) ────────────────────────────────────────────────────────

export const TASK_TYPES = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision', 'evidence_auditor', 'adversarial_auditor'] as const
export type TaskType = (typeof TASK_TYPES)[number]

const CliProviderSchema = z.object({ type: z.literal('cli'), command: z.string().min(1) })
const GatewayProviderSchema = z.object({
  type: z.literal('gateway'),
  protocol: z.enum(['openai_compatible', 'anthropic']),
  base_url: z.url()
})
const ApiKeyProviderSchema = z.object({
  type: z.literal('api_key'),
  protocol: z.enum(['openai_compatible', 'anthropic']),
  /** An environment variable that takes precedence over the key saved in Settings; optional. */
  api_key_env: z.string().min(1).optional(),
  base_url: z.url().optional()
})
export const ProviderConfigSchema = z.discriminatedUnion('type', [CliProviderSchema, GatewayProviderSchema, ApiKeyProviderSchema])
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

/** `family` names the model family when it matters (R-AUD-05); it is never inferred from the provider or model name. */
export const RouteSchema = z.object({ provider: z.string().min(1), model: z.string().min(1), family: z.string().min(1).optional() })

/** R-PROV-17: `~/.workbench/providers.yaml`, shared by every project: the providers and the default routing. */
export const GlobalConfigSchema = z
  .object({
    providers: z.record(z.string(), ProviderConfigSchema).default({}),
    routing: z.partialRecord(z.enum(TASK_TYPES), RouteSchema).default({})
  })
  .superRefine((cfg, ctx) => {
    for (const [task, route] of Object.entries(cfg.routing)) {
      if (route && !(route.provider in cfg.providers)) ctx.addIssue({ code: 'custom', path: ['routing', task, 'provider'], message: `provider "${route.provider}" is not defined` })
    }
  })
export type GlobalConfig = z.infer<typeof GlobalConfigSchema>

export const ConfigSchema = z
  .object({
    providers: z.record(z.string(), ProviderConfigSchema).default({}),
    routing: z.partialRecord(z.enum(TASK_TYPES), RouteSchema).default({}),
    execution: z
      .object({
        compile_debounce_ms: z.number().int().nonnegative().default(90000),
        /** R-PROV-19: a CLI call that prints nothing for this long, or takes this long in all, is stopped (0 = no limit). */
        cli_first_output_ms: z.number().int().nonnegative().default(90000),
        cli_total_ms: z.number().int().nonnegative().default(600000),
        max_concurrency: z.number().int().positive().default(3),
        max_retries: z.number().int().nonnegative().default(2),
        circuit_breaker: z
          .object({
            consecutive_failures: z.number().int().positive().default(4),
            max_tokens_per_10min: z.number().int().positive().default(300000)
          })
          .prefault({})
      })
      .prefault({}),
    observability: z
      .object({
        log_full_prompts: z.boolean().default(false),
        retention_days: z.number().int().positive().default(7),
        max_log_size_mb: z.number().positive().default(200)
      })
      .prefault({}),
    learning: z.object({ resolve_threshold: z.number().min(0).max(1).default(0.75), framework_web_search: z.boolean().default(true) }).prefault({})
  })
  .superRefine((cfg, ctx) => {
    for (const [task, route] of Object.entries(cfg.routing)) {
      if (route && !(route.provider in cfg.providers)) {
        ctx.addIssue({ code: 'custom', path: ['routing', task, 'provider'], message: `provider "${route.provider}" is not defined` })
      }
    }
  })
export type Config = z.infer<typeof ConfigSchema>

// ── Snapshots (R-SNAP) ──────────────────────────────────────────────────────

export const TimelineEntrySchema = z.object({
  snapshot_id: z.string().regex(/^snap_[0-9A-HJKMNP-TV-Z]{26}$/),
  ts: z.string(),
  actor: z.enum(['system', 'user']),
  reason: z.string(),
  affected_files: z.array(z.string()),
  absent: z.array(z.string()),
  trace_id: z.string().optional()
})
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>
/** The files a snapshot may put back (R-SNAP-03). Others (sessions, raw cache, settings) are kept as a record but cannot be restored. */
export const RESTORABLE_PATH = /^((concepts|claims)\/[^/]+\.md|\.workbench\/graph\.json|INDEX\.md)$/
export const isRestorable = (entry: Pick<TimelineEntry, 'affected_files' | 'absent'>) => [...entry.affected_files, ...entry.absent].every((p) => RESTORABLE_PATH.test(p))

// ── Logging (R-OBS-01) ──────────────────────────────────────────────────────

export interface LogEvent {
  ts: string
  trace_id: string
  event: string
  workspace: string
  actor: 'system' | 'user'
  payload: Record<string, unknown>
}

// ── Raw cache (R-ING-09) ────────────────────────────────────────────────────

export const RawChunkSchema = z.object({
  id: z.string(),
  section_id: z.string(),
  page: z.number().int().nullable().default(null),
  start: z.number().int(),
  end: z.number().int(),
  kind: z.enum(['paragraph', 'table', 'formula', 'code']).default('paragraph'),
  /** First 16 hex characters of SHA-256 of the exact chunk text (R-ING-12). */
  fingerprint: z.string()
})
export type RawChunk = z.infer<typeof RawChunkSchema>

export const PageRouteSchema = z.object({
  page: z.number().int(),
  route: z.enum(['text', 'vision', 'skip']),
  reasons: z.array(z.string()).default([])
})
export type PageRouteEntry = z.infer<typeof PageRouteSchema>

export const RenderProblemSchema = z.object({
  cause: z.enum(['unavailable', 'timeout', 'mapping', 'failed']),
  /** Slide numbers that stayed unread visually. */
  pages: z.array(z.number().int()),
  /** `mapping` only: rendered PDF pages vs visible slides. */
  pdf_pages: z.number().int().optional(),
  slides: z.number().int().optional(),
  detail: z.string().optional()
})
export type RenderProblem = z.infer<typeof RenderProblemSchema>

export const RawCacheMetaSchema = z.object({
  id: z.string(),
  source: z.string(),
  /** Other raw/ files with identical content (R-ING-02). */
  aliases: z.array(z.string()).default([]),
  sha256: z.string(),
  kind: z.enum(['pdf', 'docx', 'xlsx', 'pptx', 'web', 'text', 'code']),
  mode: z.enum(['text', 'vision', 'mixed', 'html', 'docx', 'xlsx', 'pptx', 'plain', 'code']),
  title: z.string(),
  pages: z.number().int().optional(),
  vision_pages: z.array(z.number().int()).default([]),
  /** R-ING-13: per-page routing decisions; empty on caches written before v0.1.1. */
  page_routes: z.array(PageRouteSchema).default([]),
  /** R-ING-12: retrieval chunks; empty on caches written before v0.1.1. */
  chunks: z.array(RawChunkSchema).default([]),
  /** R-ING-21: why risky PPTX slides were not read visually; null when they were, or there was nothing to render. */
  render_problem: RenderProblemSchema.nullish(),
  parser_version: z.number().int().default(1),
  sections: z.array(z.object({ id: z.string(), title: z.string(), start: z.number().int(), end: z.number().int(), summary: z.string() })),
  kickoff_done: z.boolean().default(false),
  created_at: z.string()
})
export type RawCacheMeta = z.infer<typeof RawCacheMetaSchema>

// ── Question queue (R-Q, roadmap §2.3) ──────────────────────────────────────

export const QUESTION_STATUSES = ['open', 'exploring', 'suspected_resolved', 'resolved'] as const
export type QuestionStatus = (typeof QUESTION_STATUSES)[number]

export const QueueItemSchema = z.object({
  id: z.string(),
  question: z.string().min(1),
  source: z.enum(['slash', 'selection', 'bubble', 'kickoff', 'claim_challenge', 'manual']),
  source_ref: z.object({ type: z.enum(['session', 'browser', 'raw', 'claim']), id_or_url: z.string(), excerpt: z.string() }).nullable().default(null),
  parent_concept_id: z.string().nullable().default(null),
  parent_session_id: z.string().nullable().default(null),
  parent_summary: z.string().default(''),
  parent_summary_finalized: z.boolean().default(false),
  /** R-Q-08: the challenge of a claim this question came from, so the same one is never queued twice. */
  challenge_id: z.string().nullable().default(null),
  /** R-Q-08: how much the answer could change the claim; informs ordering, never mastery. */
  impact: z.enum(['low', 'medium', 'high']).nullable().default(null),
  /** R-Q-08: the question contradicts something already believed; shown, never acted on automatically. */
  conflict_flag: z.boolean().default(false),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  status: z.enum(QUESTION_STATUSES),
  suspected_evidence: z
    .object({ session_id: z.string(), draft_answer: z.string(), confidence: z.number(), detected_at: z.string() })
    .nullable()
    .default(null),
  /** Session started from this question, if any. */
  session_id: z.string().nullable().default(null),
  created_at: z.string()
})
export type QueueItem = z.infer<typeof QueueItemSchema>

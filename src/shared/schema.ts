import { z } from 'zod'

// ── Concepts (R-FS-04) ──────────────────────────────────────────────────────

export const CONCEPT_STATUSES = ['blind_spot', 'exploring', 'mastered', 'needs_review'] as const
export type ConceptStatus = (typeof CONCEPT_STATUSES)[number]

export const ConceptFrontmatterSchema = z.looseObject({
  id: z.string().min(1, 'must be a non-empty string'),
  title: z.string().min(1, 'must be a non-empty string'),
  parent_id: z.string().min(1, 'must be "root" or a concept id'),
  status: z.enum(CONCEPT_STATUSES, {
    error: (issue) => `must be one of ${CONCEPT_STATUSES.join(' | ')}, got ${JSON.stringify(issue.input)}`
  }),
  related_raw: z.array(z.string()).default([]),
  updated_at: z.string('must be an ISO 8601 string')
})
export type ConceptFrontmatter = z.infer<typeof ConceptFrontmatterSchema>

export const ROOT_PARENT = 'root'

// ── Config (R-FS-10) ────────────────────────────────────────────────────────

export const TASK_TYPES = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision'] as const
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
  api_key_env: z.string().min(1),
  base_url: z.url().optional()
})
export const ProviderConfigSchema = z.discriminatedUnion('type', [CliProviderSchema, GatewayProviderSchema, ApiKeyProviderSchema])
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

const RouteSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) })

export const ConfigSchema = z
  .object({
    providers: z.record(z.string(), ProviderConfigSchema).default({}),
    routing: z.partialRecord(z.enum(TASK_TYPES), RouteSchema).default({}),
    execution: z
      .object({
        compile_debounce_ms: z.number().int().nonnegative().default(20000),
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
        log_full_prompts: z.boolean().default(true),
        retention_days: z.number().int().positive().default(7),
        max_log_size_mb: z.number().positive().default(200)
      })
      .prefault({})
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

// ── Logging (R-OBS-01) ──────────────────────────────────────────────────────

export interface LogEvent {
  ts: string
  trace_id: string
  event: string
  workspace: string
  actor: 'system' | 'user'
  payload: Record<string, unknown>
}

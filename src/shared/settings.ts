import { z } from 'zod'
import { TASK_TYPES, type TaskType } from './schema'
import type { HealthProblem } from './workspace'

export type Protocol = 'anthropic' | 'openai_compatible'

/** R-PROV-17: one provider as the Settings dialog shows it. Keys are never part of it. */
export interface ProviderEntry {
  id: string
  type: 'cli' | 'gateway' | 'api_key'
  protocol?: Protocol
  base_url?: string
  command?: string
  api_key_env?: string
  /** Where the key comes from: an environment variable wins over a saved key (R-PROV-18). */
  key: 'env' | 'saved' | 'none' | 'not_needed'
  /** Last four characters of the saved key. */
  keyTail?: string
  /** `project`: defined in this project's config.yaml, where it takes precedence over a shared one of the same name. */
  scope: 'global' | 'project'
}

export interface RouteEntry {
  provider: string
  model: string
  family?: string
}

export interface SettingsView {
  /** Whether keys can be encrypted on this machine; without it nothing is saved. */
  secure: boolean
  providers: ProviderEntry[]
  /** Default routing, shared by every project. */
  routing: Partial<Record<TaskType, RouteEntry>>
  /** This project's own choices; absent when no project is open. */
  overrides: Partial<Record<TaskType, RouteEntry>> | null
  tasks: readonly TaskType[]
  errors: string[]
}

const Id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'Use lowercase letters, digits and underscores')
const ProtocolSchema = z.enum(['anthropic', 'openai_compatible'])
const BaseUrl = z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.url().optional())

export const SaveProviderSchema = z.object({
  id: Id,
  type: z.enum(['api_key', 'gateway']),
  protocol: ProtocolSchema,
  base_url: BaseUrl,
  /** Omitted keeps the saved key. */
  api_key: z.string().max(4096).optional()
})
export type SaveProviderInput = z.infer<typeof SaveProviderSchema>

export const SetRouteSchema = z.object({
  task: z.enum(TASK_TYPES),
  scope: z.enum(['global', 'project']),
  /** null removes the entry (project: back to the default). */
  route: z.object({ provider: Id, model: z.string().trim().min(1).max(200), family: z.string().trim().min(1).max(50).optional() }).nullable()
})
export type SetRouteInput = z.infer<typeof SetRouteSchema>

export const TestProviderSchema = z.object({
  id: Id.optional(),
  protocol: ProtocolSchema,
  base_url: BaseUrl,
  /** Omitted: test with the key saved for `id`, or its environment variable. */
  api_key: z.string().max(4096).optional()
})
export type TestProviderInput = z.infer<typeof TestProviderSchema>

export interface TestResult {
  ok: boolean
  detail: string
  problem?: HealthProblem
}

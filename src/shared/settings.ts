import { z } from 'zod'
import { TASK_TYPES, type TaskType } from './schema'
import type { CliDialect } from './cli-dialect'
import type { HealthProblem } from './workspace'

export type Protocol = 'anthropic' | 'openai_compatible'

/** R-PROV-17: one provider as the Settings dialog shows it. Keys are never part of it. */
export interface ProviderEntry {
  id: string
  type: 'cli' | 'gateway' | 'api_key'
  protocol?: Protocol
  base_url?: string
  command?: string
  /** A command-line provider's dialect and the models its own tool offers (read from the tool's local cache; empty when none can be read). */
  dialect?: CliDialect
  /** R-PROV-23: the models last fetched from the service (or read from the tool's own cache), and when. */
  models?: string[]
  modelsFetchedAt?: string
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

const Scope = z.enum(['global', 'project']).default('global')
const RequiredUrl = z.url('A base URL is required')

/** R-PROV-17: a provider is a hosted API (`api_key`), a local or hosted gateway that needs no key (`gateway`), or a command-line tool (`cli`). */
export const SaveProviderSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('api_key'),
    id: Id,
    scope: Scope,
    protocol: ProtocolSchema,
    base_url: BaseUrl,
    /** Omitted keeps the saved key. */
    api_key: z.string().max(4096).optional()
  }),
  z.object({ type: z.literal('gateway'), id: Id, scope: Scope, protocol: ProtocolSchema, base_url: RequiredUrl }),
  /** Only the command: its arguments follow from the tool (R-PROV-08 / R-PROV-09). */
  z.object({ type: z.literal('cli'), id: Id, scope: Scope, command: z.string().trim().min(1).max(300) })
])
export type SaveProviderInput = z.input<typeof SaveProviderSchema>

export const SetRouteSchema = z.object({
  task: z.enum(TASK_TYPES),
  scope: z.enum(['global', 'project']),
  /** null removes the entry (project: back to the default). */
  route: z.object({ provider: Id, model: z.string().trim().min(1).max(200), family: z.string().trim().min(1).max(50).optional() }).nullable()
})
export type SetRouteInput = z.infer<typeof SetRouteSchema>

export const TestProviderSchema = z.object({
  id: Id.optional(),
  /** A gateway is tested without a key. */
  type: z.enum(['api_key', 'gateway']).default('api_key'),
  protocol: ProtocolSchema,
  base_url: BaseUrl,
  /** Omitted: test with the key saved for `id`, or its environment variable. */
  api_key: z.string().max(4096).optional()
})
export type TestProviderInput = z.infer<typeof TestProviderSchema>

/** R-PROV-23: the answer to a refresh of one provider's model list. */
export interface RefreshResult {
  ok: boolean
  models: string[]
  fetchedAt: string
  detail?: string
  problem?: HealthProblem
}

export interface TestResult {
  ok: boolean
  detail: string
  problem?: HealthProblem
}

/** R-PROV-27: a command-line tool found on this machine, as Settings shows it. Nothing here costs a model call. */
export interface DetectedCli {
  dialect: CliDialect
  /** The provider id it would be saved under. */
  id: 'claude_cli' | 'codex_cli'
  command: string
  installed: boolean
  version: string | null
  /** `ready`: a login or an API key was found; `unauthenticated`: installed but none was found; `unknown`: the tool keeps its login where it cannot be read from here. */
  authStatus: 'ready' | 'unauthenticated' | 'unknown'
  /** The model the tool's own settings choose, if they do. */
  defaultModel: string | null
  /** The models the tool lists, with its default first. */
  models: { id: string; isDefault?: boolean }[]
  /** Installed, but the tool has not written its model list yet (running it once, signed in, does). */
  cacheMissing: boolean
}

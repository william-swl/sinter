import type { ConceptStatus } from './schema'

/** Read-only view of an open workspace, pushed to the renderer. */
export interface WorkspaceView {
  root: string
  name: string
  /** Root with the home directory shown as `~`. */
  displayPath: string
  concepts: ConceptRow[]
  invalid: { file: string; reason: string; problem: FileProblem }[]
  raw: { file: string; name: string; kind: RawKind }[]
  sessions: { file: string; id: string; title: string }[]
  masteredCount: number
}

export interface ConceptRow {
  id: string
  title: string
  status: ConceptStatus
  slug: string
  file: string
  depth: number
}

export type RawKind = 'pdf' | 'web' | 'code' | 'text' | 'other'

export interface RecentWorkspace {
  root: string
  name: string
  displayPath: string
  exists: boolean
  conceptCount: number
  lastOpenedAt: string
}

export interface ProviderHealth {
  id: string
  type: 'cli' | 'gateway' | 'api_key'
  /** null while the check is running. */
  ok: boolean | null
  detail?: string
  problem?: HealthProblem
}

export interface ProviderStatus {
  providers: ProviderHealth[]
  circuit: { open: boolean; reason?: string; cause?: CircuitCause }
  configErrors: string[]
  /** Model per provider id from routing, for display (first route wins). */
  models: Record<string, string>
}

/** Structured reason a concept file is invalid; the renderer localizes it (R-FS-04, R-FS-06). */
export type FileProblem =
  | { kind: 'missing_frontmatter' }
  | { kind: 'yaml_syntax'; line: number }
  | { kind: 'field_required'; key: string }
  | { kind: 'field_enum'; key: string; line: number | null; allowed: string[]; got: string }
  | { kind: 'field_invalid'; key: string; line: number | null; message: string }
  | { kind: 'duplicate_id'; id: string; otherFile: string }
  | { kind: 'missing_parent'; parentId: string }
  | { kind: 'invalid_parent'; parentId: string }
  | { kind: 'cycle' }

/** Structured provider health problem; the renderer localizes it (R-PROV-07). */
export type HealthProblem =
  | { kind: 'unreachable'; url: string }
  | { kind: 'command_not_found'; command: string }
  | { kind: 'key_missing'; env: string }
  | { kind: 'http_status'; status: number }
  | { kind: 'other'; message: string }

/** Why the circuit breaker opened (R-PROV-04 / R-PROV-05). */
export type CircuitCause = { kind: 'failures'; count: number } | { kind: 'tokens'; tokens: number; budget: number }

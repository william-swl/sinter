import type { ConceptCoverage, ConceptRole, ClaimStatus, ConceptStatus, EvidenceLight, RenderProblem, RigorLight } from './schema'

/** Read-only view of an open workspace, pushed to the renderer. */
export interface WorkspaceView {
  graph?: import('./desktop').Graph
  layout?: unknown
  indexText?: string
  root: string
  name: string
  /** Root with the home directory shown as `~`. */
  displayPath: string
  concepts: ConceptRow[]
  invalid: { file: string; reason: string; problem: FileProblem }[]
  /** `indexed`: a raw_cache entry exists for this file's content (R-ING-02). */
  raw: { file: string; name: string; kind: RawKind; indexed: boolean; /** Number of sections in the cache entry (R-ING-24). */ sections?: number; /** R-ING-21 */ render?: RenderProblem | null }[]
  sessions: { file: string; id: string; title: string }[]
  /** R-CLM-01: empty until the first claim exists; the claims section stays hidden then. */
  claims: ClaimRow[]
  masteredCount: number
}

export interface ClaimRow {
  id: string
  title: string
  status: ClaimStatus
  slug: string
  file: string
  evidence_light: EvidenceLight
  rigor_light: RigorLight
  impact_alert: boolean
  related_concepts: string[]
}

export interface ConceptRow {
  parent_id?: string
  id: string
  title: string
  status: ConceptStatus
  slug: string
  file: string
  depth: number
  /** R-FW-01: the domain framework's view of this node. */
  role?: ConceptRole
  coverage?: ConceptCoverage
  prereqs?: string[]
  locked?: boolean
}

export type RawKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'web' | 'code' | 'text' | 'other'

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
  circuit: { open: boolean; reason?: string; cause?: CircuitCause; providers?: { id: string; reason: string; cause: CircuitCause }[] }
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

/** Why a background task (ingest, chat, compile) failed; the renderer localizes it. */
export type TaskProblem =
  | { kind: 'unsupported'; ext: string }
  | { kind: 'unreadable'; message: string }
  | { kind: 'cancelled' }
  | { kind: 'circuit_open' }
  | { kind: 'no_route'; task: string }
  | { kind: 'provider'; message: string; health?: HealthProblem }
  | { kind: 'invalid_output'; message: string }

export type IngestState = 'queued' | 'parsing' | 'rendering' | 'vision' | 'summarizing' | 'kickoff' | 'canceling' | 'failed'

/** Live state of a raw/ file that is being (or failed to be) ingested. Done files have no status. */
/** What a batch import did: the new raw/ paths, and the files that could not be copied (each with why). */
export interface ImportResult {
  added: string[]
  failed: { path: string; reason: string }[]
}

export interface IngestStatus {
  file: string
  state: IngestState
  progress?: { done: number; total: number }
  problem?: TaskProblem
}

/** A readable source anchor (`[^raw/paper.pdf#p12_chunk3]`) resolved against the current cache (R-ING-14). */
export interface Citation {
  raw: string
  source: string
  chunkId: string
  page: number | null
  status: 'valid' | 'source_missing' | 'chunk_missing' | 'fingerprint_changed' | 'source_changed'
}

/** Read-only source passage shown beside the answer (R-ING-14). */
export interface SourcePassage {
  source: string
  chunkId: string
  page: number | null
  /** Sheet range such as `A41:C60` for XLSX citations, otherwise null. */
  range: string | null
  title: string
  sectionTitle: string
  anchor: string
  fingerprint: string
  status: Citation['status']
  /** Cache text around the cited chunk; `before + text + after` is the readable context. */
  text: string
  before: string
  after: string
  extraction: 'text' | 'vision' | 'mixed' | 'html' | 'docx' | 'xlsx' | 'pptx' | 'plain' | 'code'
  /** Page-level parser risks from page_routes, localized by the renderer. */
  risk: string[]
  /** R-ING-21: why some slides of this deck were not read visually, if any. */
  render: RenderProblem | null
}

/** R-ING-26: the reading order of an ingested source, for stepping through it and jumping between sections. */
export interface SourceOutline {
  source: string
  title: string
  sections: { id: string; title: string }[]
  chunks: { id: string; sectionId: string; page: number | null }[]
}

/** R-DESK-17: where a word is found in the workspace's text. `before`/`match`/`after` are one line around the first match. */
export const MAX_SEARCH_HITS = 30
type HitBase = { id: string; title: string; before: string; match: string; after: string; at: number }
export type SearchHit =
  | (HitBase & { kind: 'concept'; slug: string })
  | (HitBase & { kind: 'claim' })
  | (HitBase & { kind: 'session' })
  | (HitBase & { kind: 'raw'; source: string; chunkId: string; page: number | null })

/** R-CTX-11: passages attached by hand to a session, and the characters all of its excerpts together may take. */
export const MAX_MANUAL_SOURCES = 5
export const SOURCE_BUDGET_CHARS = 20000

/** One chat message as shown in the UI (R-CTX-07). */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  at: string
  model?: string
  bubbles?: string[]
  /** Indexes of bubbles already queued. */
  queued?: number[]
  cacheHit?: number
  /** Token counts of the call that produced this reply (R-PROV-14); absent on replies written before they were recorded. */
  usage?: CacheUsage
  citations?: Citation[]
  error?: TaskProblem
}

/** What went into a session's fixed system prompt (R-CTX-01). */
export interface ContextInfo {
  indexChars: number
  parentSummary: 'none' | 'temp' | 'final'
  parentPreview: string
  /** The whole parent summary (the preview is its first 200 characters); the dialog that opens from the chip shows this. */
  parentFull?: string
  routed: {
    cacheId: string
    sectionId: string
    chunkId: string
    page: number | null
    /** Readable anchor such as `[^raw/paper.pdf#p12_chunk3]`. */
    anchor: string
    source: string
    title: string
    chars: number
    /** Attached by hand rather than picked by the router (R-CTX-11). */
    manual?: boolean
  }[]
  totalChars: number
}

/** Prompt tokens of one model call, cached ones included (R-PROV-14). */
export interface CacheUsage {
  input: number
  cacheRead: number
  cacheCreation: number
}

/** R-OBS-08: cache hit of one session, summed over the replies whose token counts were recorded. */
export interface SessionCacheStats {
  id: string
  title: string
  turns: number
  input: number
  cacheRead: number
  /** Hit rate of the most recent recorded reply; null when none. */
  last: number | null
  /** Replies written before token counts were recorded; they are not part of the sums. */
  unrecorded: number
}

export interface TaskCacheStats {
  task: string
  calls: number
  input: number
  cacheRead: number
}

/** R-OBS-08: a cache read counts for a tenth of a fresh input token (`CACHE_READ_WEIGHT` in the router), so each one saves nine tenths. */
export const savedTokens = (cacheRead: number): number => Math.round(cacheRead * 0.9)

export interface CacheStats {
  /** Newest session first. */
  sessions: SessionCacheStats[]
  /** Background tasks since the app started. */
  background: TaskCacheStats[]
  /** Everything above added together; `hitRate` is null before any prompt was counted. */
  summary: { input: number; cacheRead: number; savedTokens: number; hitRate: number | null; turns: number }
}

export interface SessionView {
  id: string
  title: string
  conceptId: string | null
  questionId: string | null
  parentSessionId: string | null
  createdAt: string
  summary: string
  summaryFinal: boolean
  messages: ChatMessage[]
  context: ContextInfo
  /** A reply is being generated. */
  busy: boolean
}

export type CompilerState =
  | { state: 'idle' }
  | { state: 'debouncing'; pending: number; nextAt: string; concepts: string[] }
  | { state: 'running'; pending: number }
  | { state: 'error'; pending: number; problem: TaskProblem; concepts: string[] }

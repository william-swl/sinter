/**
 * Typed IPC contract shared by main, preload and renderer.
 * Every channel is listed here once; preload exposes exactly these methods as `window.sinter`.
 */
import type { QueueItem, TimelineEntry } from './schema'
import type { CompilerState, IngestStatus, ProviderStatus, RecentWorkspace, SessionView, TaskProblem, WorkspaceView } from './workspace'

export type ThemeSource = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export interface AppInfo {
  version: string
  platform: string
}

/** Why a workspace could not be opened or created (R-DESK-20); the renderer words it in the interface language. */
export type OpenFailure = 'locked' | 'locked_elsewhere' | 'not_empty' | 'missing' | 'denied' | 'not_recent' | 'other'

/** Outcome of opening or creating a workspace; failures are also shown as a native dialog by main. */
export type OpenResult = { status: 'opened'; view: WorkspaceView } | { status: 'canceled' } | { status: 'error'; reason: OpenFailure; message: string }

export const IpcChannel = {
  getAppInfo: 'app:getInfo',
  setTheme: 'theme:set',
  layout: 'desktop:layout',
  readSession: 'desktop:readSession',
  cacheStats: 'desktop:cacheStats',
  settingsGet: 'settings:get',
  settingsSaveProvider: 'settings:saveProvider',
  settingsRemoveProvider: 'settings:removeProvider',
  settingsSetRoute: 'settings:setRoute',
  settingsTest: 'settings:test',
  settingsRefreshModels: 'settings:refreshModels',
  settingsUseShared: 'settings:useShared',
  settingsDetectClis: 'settings:detectClis',
  desktopState: 'desktop:state',
  focusSession: 'desktop:focusSession',
  note: 'desktop:note',
  change: 'desktop:change',
  preview: 'desktop:preview',
  logs: 'desktop:logs',
  feedback: 'desktop:feedback',
  report: 'desktop:report',
  saveReport: 'desktop:saveReport',
  config: 'desktop:config',
  browser: 'desktop:browser',
  workspaceCurrent: 'workspace:current',
  workspaceStartupFailure: 'workspace:startupFailure',
  workspaceRecent: 'workspace:recent',
  workspaceOpenDialog: 'workspace:openDialog',
  workspaceCreateDialog: 'workspace:createDialog',
  workspaceOpenRecent: 'workspace:openRecent',
  workspaceRemoveRecent: 'workspace:removeRecent',
  workspaceSearch: 'workspace:search',
  providersStatus: 'providers:status',
  providersResume: 'providers:resume',
  providersRecheck: 'providers:recheck',
  historyList: 'history:list',
  historyRestore: 'history:restore',
  logUiAction: 'log:uiAction',
  ingestPick: 'ingest:pick',
  ingestImport: 'ingest:import',
  ingestFile: 'ingest:file',
  ingestReingest: 'ingest:reingest',
  ingestCancel: 'ingest:cancel',
  ingestDelete: 'ingest:delete',
  ingestStatus: 'ingest:status',
  sourceOutline: 'source:outline',
  sourceCitations: 'source:citations',
  sourceRead: 'source:read',
  briefPreview: 'brief:preview',
  briefExport: 'brief:export',
  auditStatus: 'audit:status',
  auditRun: 'audit:run',
  claimRead: 'claim:read',
  claimDraft: 'claim:draft',
  claimCreate: 'claim:create',
  claimDelete: 'claim:delete',
  claimUpdate: 'claim:update',
  claimStatus: 'claim:status',
  claimRigor: 'claim:rigor',
  claimChallenge: 'claim:challenge',
  claimVerified: 'claim:verified',
  claimImpacts: 'claim:impacts',
  claimAckImpact: 'claim:ackImpact',
  sourcesLedger: 'sources:ledger',
  sourcesSaveLedger: 'sources:saveLedger',
  sourcesInfo: 'sources:info',
  sourcesSetJudgement: 'sources:setJudgement',
  sourcesLinks: 'sources:links',
  sourcesFetchLinks: 'sources:fetchLinks',
  sourcesCancelLinks: 'sources:cancelLinks',
  sourcesLinkResults: 'sources:linkResults',
  queueList: 'queue:list',
  queueFlags: 'queue:flags',
  queueConfirm: 'queue:confirm',
  queueReject: 'queue:reject',
  queueAdd: 'queue:add',
  queueSetConcept: 'queue:setConcept',
  queueReword: 'queue:reword',
  queueDelete: 'queue:delete',
  queueExplore: 'queue:explore',
  sessionOpen: 'session:open',
  sessionSend: 'session:send',
  sessionRetry: 'session:retry',
  sessionRewind: 'session:rewind',
  sessionCancel: 'session:cancel',
  sessionRename: 'session:rename',
  sessionSetSources: 'session:setSources',
  sessionDelete: 'session:delete',
  sessionQueueBubble: 'session:queueBubble',
  sessionQueueSelection: 'session:queueSelection',
  compilerState: 'compiler:state',
  compilerFlush: 'compiler:flush',
  compilerSkip: 'compiler:skip',
  frameworkRefresh: 'framework:refresh'
} as const

/** Main → renderer push events. */
export const IpcEvent = {
  workspaceChanged: 'workspace:changed',
  providersChanged: 'providers:changed',
  traceChanged: 'trace:changed',
  queueChanged: 'queue:changed',
  ingestChanged: 'ingest:changed',
  sessionChanged: 'session:changed',
  chatDelta: 'chat:delta',
  compilerChanged: 'compiler:changed',
  confirmExit: 'desktop:confirm-exit',
  menuCommand: 'desktop:menuCommand',
  fullscreen: 'desktop:fullscreen',
  closeTab: 'desktop:closeTab',
  browserUpdate: 'browser:update',
  ledgerChanged: 'sources:ledgerChanged',
  linksProgress: 'sources:linksProgress',
  notice: 'notice'
} as const

/** Notices the renderer shows as toasts. */
export type Notice =
  { kind: 'kickoff_done'; file: string; concepts: number; questions: number } | { kind: 'ingest_failed'; file: string; problem: TaskProblem }

export interface IpcEventPayloads {
  [IpcEvent.confirmExit]: undefined
  [IpcEvent.menuCommand]: 'open' | 'create' | 'settings' | 'left' | 'right'
  [IpcEvent.fullscreen]: boolean
  [IpcEvent.closeTab]: undefined
  [IpcEvent.browserUpdate]: import('./browser').BrowserUpdate
  [IpcEvent.workspaceChanged]: WorkspaceView | null
  [IpcEvent.providersChanged]: ProviderStatus
  [IpcEvent.traceChanged]: string
  [IpcEvent.queueChanged]: QueueItem[]
  [IpcEvent.ingestChanged]: IngestStatus[]
  [IpcEvent.sessionChanged]: SessionView
  [IpcEvent.chatDelta]: { sessionId: string; messageId: string; delta: string }
  [IpcEvent.compilerChanged]: CompilerState
  [IpcEvent.notice]: Notice
  [IpcEvent.ledgerChanged]: import('./sources').LedgerState
  [IpcEvent.linksProgress]: { file: string; results: import('./sources').LinkResult[] }
}
export type IpcEventName = keyof IpcEventPayloads

export interface SinterApi {
  dirty(value: boolean): void
  /** Whether there is a tab for ⌘W to close; the native menu greys the item otherwise. */
  canCloseTab(value: boolean): void
  exitDecision(ok: boolean): void
  getAppInfo(): Promise<AppInfo>
  /** Sync the native window chrome (title bar, background) with the renderer theme. */
  setTheme(source: ThemeSource): Promise<void>
  layout(root: string, model: unknown): Promise<void>
  readSession(id: string): Promise<import('./workspace').SessionView>
  /** R-OBS-08: prompt-cache hit per session and for background tasks. */
  cacheStats(): Promise<import('./workspace').CacheStats>
  desktopState(language: 'en' | 'zh'): Promise<boolean>
  focusSession(id: string | null): Promise<void>
  note(root: string, id: string): Promise<import('./desktop').Note>
  change(root: string, value: import('./desktop').Change): Promise<import('./desktop').Outcome>
  preview(id: string): Promise<{ file: string; before: string; after: string }[]>
  logs(): Promise<import('./schema').LogEvent[]>
  feedback(root: string, input: unknown): Promise<void>
  report(zh: boolean): Promise<string>
  saveReport(): Promise<string | null>
  config(): Promise<void>
  browser(input: import('./browser').Action): Promise<string>
  workspace: {
    current(): Promise<WorkspaceView | null>
    /** Why the workspace of the last session was not reopened at start, if it could not be. */
    startupFailure(): Promise<{ reason: OpenFailure; message: string } | null>
    recent(): Promise<RecentWorkspace[]>
    openDialog(): Promise<OpenResult>
    createDialog(): Promise<OpenResult>
    openRecent(root: string): Promise<OpenResult>
    removeRecent(root: string): Promise<void>
    /** The first match of a word in each concept, claim, session and ingested source (R-DESK-17). */
    search(query: string): Promise<import('./workspace').SearchHit[]>
  }
  providers: {
    status(): Promise<ProviderStatus>
    /** Resume the paused background calls of one provider, or everything (R-PROV-06). */
    resume(providerId?: string): Promise<void>
    /** Check every provider again and re-read the login shell's environment (R-PROV-07, R-PROV-10). */
    recheck(): Promise<void>
  }
  history: {
    list(): Promise<TimelineEntry[]>
    restore(snapshotId: string): Promise<void>
  }
  logUiAction(action: string, detail?: Record<string, string | number | boolean>): Promise<void>
  ingest: {
    /** Native file picker → copy into raw/ (R-ING-10). Returns the new raw/ paths. */
    pick(): Promise<import('./workspace').ImportResult>
    /** Files dropped onto the vault. */
    importFiles(files: File[]): Promise<import('./workspace').ImportResult>
    /** Ingest (or retry) a file already in raw/. */
    file(path: string): Promise<void>
    /** Explicitly rebuild the cache for an already indexed file (R-ING-13). */
    reingest(path: string): Promise<void>
    /** Take a queued file out of the queue, or stop the one being ingested (R-ING-25). */
    cancel(path: string): Promise<void>
    /** Delete a raw file and what was derived from it (R-DESK-15). */
    delete(path: string): Promise<void>
    status(): Promise<IngestStatus[]>
  }
  source: {
    /** Read a cited passage through the current cache; arbitrary paths are never accepted. */
    read(source: string, chunkId: string): Promise<import('./workspace').SourcePassage>
    /** Sections and chunks of an ingested file, or null when it has not been ingested (R-ING-26). */
    outline(source: string): Promise<import('./workspace').SourceOutline | null>
    /** Check the `[^source#chunk]` anchors in a text against the current cache (R-ING-14). */
    citations(text: string): Promise<import('./workspace').Citation[]>
  }
  brief: {
    /** The Markdown of a research brief for the chosen concepts and claims; built from the project alone (R-BRIEF-01). */
    preview(request: { concepts: string[]; claims: string[]; zh: boolean }): Promise<{ title: string; markdown: string; hash: string; flagged: number }>
    /** Save exactly what `preview` showed; `changed` if the project moved on since (R-BRIEF-02). */
    export(request: { concepts: string[]; claims: string[]; zh: boolean }, hash: string): Promise<{ status: 'saved'; path: string } | { status: 'cancelled' | 'changed' }>
  }
  audit: {
    /** The stored evidence audit of a claim or concept and whether it still matches (R-AUD-04). */
    status(id: string): Promise<{ audit: import('./audit').EvidenceAudit | null; current: boolean; configured: boolean; corrupt?: boolean }>
    /** Run it now, even if the stored result is current. */
    run(id: string): Promise<import('./audit').AuditOutcome>
  }
  claims: {
    read(id: string): Promise<import('./claims').ClaimDoc>
    /** Ask the model for wording to start from. Writes nothing (R-CLM-05). */
    draft(input: import('./claims').ClaimDraftRequest): Promise<import('./claims').ClaimDraft>
    /** Delete a claim with its audit records; History can bring the file back (R-DESK-15). */
    delete(input: { id: string; hash: string }): Promise<import('./claims').ClaimOutcome>
    /** Create a hypothesis from wording the person confirmed (R-CLM-04). */
    create(input: import('./claims').ClaimCreateInput): Promise<{ id: string; file: string } | 'invalid'>
    /** Save edited words; never changes the status or the lights. */
    update(input: import('./claims').ClaimUpdateInput): Promise<import('./claims').ClaimOutcome>
    /** Run the adversarial check by hand (R-AUD-06). Blocked without a different declared model family. */
    runRigor(id: string, confirmEvidence?: boolean): Promise<{ outcome: 'done' | 'blocked' | 'evidence_warning' | 'discarded' | 'failed' | 'missing'; block?: 'no_route' | 'family_missing' | 'compiler_family_unknown' | 'same_family'; added?: number; problem?: TaskProblem }>
    /** Your decision on one challenge: turn it into a question, archive a rebuttal, or ignore it. */
    handleChallenge(input: { id: string; hash: string; challenge_id: string; action: 'question' | 'archive' | 'ignore' | 'reopen'; note?: string }): Promise<'ok' | 'conflict' | 'invalid'>
    /** Mark the rigor check finished; only possible when no challenge is open. */
    markVerified(input: { id: string; hash: string }): Promise<'ok' | 'conflict' | 'open_challenges' | 'no_challenges' | 'invalid'>
    /** Passages that met a failure condition you confirmed (R-AUD-07). */
    impacts(id: string): Promise<{ condition_id: string; condition: string; anchor: string; excerpt: string; detected_at: string; acknowledged: boolean }[]>
    /** You have seen the alert: clears it without changing status or lights. */
    acknowledgeImpact(input: { id: string; hash: string }): Promise<'ok' | 'conflict' | 'invalid'>
    /** The only way a claim's status changes. */
    setStatus(input: import('./claims').ClaimStatusInput): Promise<import('./claims').ClaimOutcome>
  }
  sources: {
    /** The global ledger as in force (R-SRC-01). */
    ledger(): Promise<import('./sources').LedgerState>
    saveLedger(entries: import('./sources').LedgerEntry[]): Promise<void>
    /** Resolved tier, domain and doubts of one indexed raw file (R-SRC-02). */
    info(file: string): Promise<import('./sources').SourceInfo>
    setJudgement(file: string, patch: import('./sources').JudgementPatchInput): Promise<import('./sources').SourceInfo>
    /** Links found locally in a report; makes no request (R-SRC-04). */
    links(file: string): Promise<import('./sources').LinkCandidate[]>
    /** Fetch exactly these links of the report (R-SRC-05); progress arrives as `sources:linksProgress`. */
    fetchLinks(file: string, urls: string[]): Promise<import('./sources').LinkResult[]>
    /** What the fetches of this report have found so far, for a view opened after they started (R-SRC-05). */
    linkResults(file: string): Promise<import('./sources').LinkResult[]>
    /** Stops the fetches of this report only (R-SRC-05). */
    cancelLinks(file?: string): Promise<void>
  }
  queue: {
    list(): Promise<QueueItem[]>
    setFlags(id: string, flags: { pinned?: boolean; archived?: boolean }): Promise<void>
    confirm(id: string): Promise<void>
    reject(id: string): Promise<void>
    explore(id: string): Promise<SessionView>
    /** Add a question by hand (R-Q-01); an identical open one is returned instead of a duplicate (R-Q-02). */
    add(question: string, conceptId?: string | null): Promise<QueueItem>
    /** Move a question that is not yet resolved under a concept, or out of any (R-Q-11). */
    setConcept(id: string, conceptId: string | null): Promise<QueueItem>
    /** Reword or delete a question you typed yourself that has not been explored (R-Q-10). */
    reword(id: string, question: string): Promise<QueueItem>
    delete(id: string): Promise<void>
  }
  /** R-PROV-17 / R-PROV-18: providers, routing and API keys. Keys can be written and tested, never read back. */
  settings: {
    get(): Promise<import('./settings').SettingsView>
    saveProvider(input: import('./settings').SaveProviderInput): Promise<void>
    removeProvider(id: string): Promise<void>
    setRoute(input: import('./settings').SetRouteInput): Promise<void>
    test(input: import('./settings').TestProviderInput): Promise<import('./settings').TestResult>
    /** R-PROV-23: asks one provider for its models now and keeps the answer; the reply is what is kept, or why not. */
    refreshModels(id: string): Promise<import('./settings').RefreshResult>
    /** R-PROV-27: looks for the `claude` and `codex` tools on this machine; `fresh` re-reads the login shell first (a tool installed a moment ago). */
    detectClis(fresh?: boolean): Promise<import('./settings').DetectedCli[]>
    /** Drop this project's own providers and routing so it follows the shared settings. */
    useShared(): Promise<void>
  }
  session: {
    open(id: string): Promise<SessionView>
    send(id: string, text: string, attachment?: string): Promise<{ queued?: QueueItem }>
    retry(id: string): Promise<void>
    /** R-CTX-13: answer again from a message — the last reply is written afresh, or a question of yours is re-sent (with new text if given), dropping what followed. */
    rewind(id: string, messageId: string, text?: string): Promise<void>
    /** Stop the active reply; the partial answer is kept (R-CTX-08). */
    cancel(id: string): Promise<void>
    /** Change the title shown for a session (R-DESK-15). */
    rename(id: string, title: string): Promise<void>
    /** Attach up to five ingested passages by hand, or let the router pick the automatic ones again (R-CTX-11). */
    setSources(id: string, picks: { source: string; chunkId: string }[], reroute?: boolean): Promise<SessionView>
    /** Delete the transcript; it is not kept in History (R-DESK-15). */
    delete(id: string): Promise<void>
    queueBubble(id: string, messageId: string, index: number): Promise<QueueItem>
    queueSelection(id: string, text: string): Promise<QueueItem | null>
  }
  compiler: {
    state(): Promise<CompilerState>
    flush(): Promise<void>
    /** Drop the batches that failed to compile and clear the failure (R-COMP-06). Returns how many were dropped. */
    skip(): Promise<number>
  }
  framework: {
    /** R-FW-08: runs the framework update again over the newest source and the whole framework. */
    refresh(): Promise<'done' | 'no_source' | 'failed'>
  }
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEventPayloads[E]) => void): () => void
}

export const THEME_SOURCES: readonly ThemeSource[] = ['system', 'light', 'dark']

export function isThemeSource(value: unknown): value is ThemeSource {
  return typeof value === 'string' && (THEME_SOURCES as readonly string[]).includes(value)
}

/** Window background per theme; mirrors `--bg-app` in tokens.css to avoid a flash on resize. */
export const WINDOW_BACKGROUND: Record<ResolvedTheme, string> = {
  dark: '#0C0D10',
  light: '#F3F4F7'
}

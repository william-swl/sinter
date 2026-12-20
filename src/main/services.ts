import { clearSearchCache, searchWorkspace } from './workspace/search'
import { deleteClaim } from './learning/entities'
import { diffLines } from 'diff'
import { feedback } from './observability/feedback'
import { report } from './observability/diagnostic'
import { CONFIG_FILE } from './workspace/config'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readNote, change } from './learning/graph'
import { readSourceOutline, readSourcePassage, resolveCitations } from './ingest/citations'
import { readLogs } from './observability/logger'
import { saveState } from './workspace/state'
import type { QueueItem, TimelineEntry } from '../shared/schema'
import type { IpcEventName, IpcEventPayloads, OpenFailure, OpenResult } from '../shared/ipc'
import type { CompilerState, ImportResult, IngestStatus, ProviderHealth, ProviderStatus, RecentWorkspace, TaskCacheStats, SessionView, WorkspaceView } from '../shared/workspace'
import { LearningEngine } from './learning/engine'
import { createClaim, draftClaim, readClaim, setClaimStatus, updateClaim } from './learning/claims'
import { handleChallenge, markRigorVerified, runRigor } from './audit/rigor'
import { acknowledgeImpact, readImpacts } from './audit/impact'
import { AuditService } from './audit/service'
import { buildBrief } from './brief/brief'
import { LedgerStore } from './sources/ledger'
import { saveFetchedRaw, SourcesService } from './sources/service'
import type { LedgerEntry, LedgerState } from '../shared/sources'
import { listTimeline, restoreChanges } from './history/snapshots'
import { createProviders } from './providers/factory'
import { GlobalProviders } from './providers/global-config'
import type { SearchHit } from './browser/search'
import { ModelCatalog } from './providers/model-catalog'
import { KeyStore, type Cipher } from './providers/keystore'
import { SettingsService } from './providers/settings'
import { loginShellEnv, resetLoginShellEnv } from './providers/login-shell-env'
import type { DetectedCli } from '../shared/settings'
import { ProviderRouter } from './providers/router'
import { WorkspaceLockedElsewhereError, WorkspaceLockedError } from './workspace/lock'
import { WorkspaceManager } from './workspace/manager'
import { FolderNotEmptyError } from './workspace/skeleton'
import type { Workspace } from './workspace/workspace'

export interface ServiceHooks {
  userDataDir: string
  /** R-PROV-27: finds the local command-line tools; when given, the first providers.yaml follows what it finds. */
  detectClis?(env: NodeJS.ProcessEnv): Promise<DetectedCli[]>
  guestOpen?(ws: Workspace): Promise<void>
  guestClose?(): void
  browser?(input: unknown): Promise<string>
  /** R-FW-03: a quiet web search for the domain framework. */
  search?(queries: string[], signal: AbortSignal): Promise<SearchHit[]>
  saveReport?(body: string): Promise<string | null>
  /** R-BRIEF-02: the research brief is saved separately from the diagnostic report. */
  saveBrief?(body: string): Promise<string | null>
  config?(path: string): Promise<void>
  pickFolder(kind: 'open' | 'create'): Promise<string | null>
  /** Move a file to the system Trash (so it can be taken back); rejects when the system cannot. */
  trashItem?(absPath: string): Promise<void>
  emitWorkspace(view: WorkspaceView | null): void
  emitProviders(status: ProviderStatus): void
  emitTrace(traceId: string): void
  /** Push any other main → renderer event. */
  emit<E extends IpcEventName>(event: E, payload: IpcEventPayloads[E]): void
  pickFiles?(): Promise<string[]>
  /** Where the global source ledger lives; defaults to `~/.workbench/sources.yaml`. */
  ledgerPath?: string
  env?: () => Promise<NodeJS.ProcessEnv>
  /** Where the shared providers live; defaults to `~/.workbench/providers.yaml`. */
  providersPath?: string
  /** Where encrypted API keys are kept; defaults to `<userData>/keys.json`. */
  keysPath?: string
  /** The system keychain (Electron `safeStorage`); without it keys cannot be saved. */
  cipher?: Cipher
}

const NO_CIPHER: Cipher = {
  isEncryptionAvailable: () => false,
  encryptString: () => {
    throw new Error('Secure storage is not available')
  },
  decryptString: () => {
    throw new Error('Secure storage is not available')
  }
}

const EMPTY_STATUS: ProviderStatus = { providers: [], circuit: { open: false }, configErrors: [], models: {} }

/** Everything the IPC layer can ask of the app; one workspace and its router at a time. */
function openFailure(e: unknown): { reason: OpenFailure; message: string } {
  const code = (e as NodeJS.ErrnoException).code
  const reason: OpenFailure =
    e instanceof WorkspaceLockedError ? 'locked' : e instanceof WorkspaceLockedElsewhereError ? 'locked_elsewhere' : e instanceof FolderNotEmptyError ? 'not_empty' : code === 'ENOENT' ? 'missing' : code === 'EACCES' || code === 'EPERM' ? 'denied' : 'other'
  return { reason, message: (e as Error).message }
}

export class AppServices {
  readonly manager: WorkspaceManager
  private router: ProviderRouter | null = null
  private engine: LearningEngine | null = null
  private status: ProviderStatus = EMPTY_STATUS
  private sourcesService: SourcesService | null = null
  private auditService: AuditService | null = null
  readonly ledger: LedgerStore
  readonly globals: GlobalProviders
  readonly keys: KeyStore
  readonly settings: SettingsService
  private globalErrors: string[] = []

  constructor(private readonly hooks: ServiceHooks) {
    this.ledger = new LedgerStore(hooks.ledgerPath)
    this.globals = new GlobalProviders(hooks.providersPath, hooks.detectClis ? async () => hooks.detectClis!(await (hooks.env ?? loginShellEnv)()) : undefined)
    this.keys = new KeyStore(hooks.keysPath ?? join(hooks.userDataDir, 'keys.json'), hooks.cipher ?? NO_CIPHER)
    this.settings = new SettingsService({
      globals: this.globals,
      keys: this.keys,
      catalog: new ModelCatalog(hooks.providersPath ? join(dirname(hooks.providersPath), 'model-catalog.json') : undefined),
      env: () => (this.hooks.env ?? loginShellEnv)(),
      ...(hooks.detectClis ? { detect: hooks.detectClis } : {}),
      project: () => {
        const ws = this.manager.current
        return ws ? { root: ws.root, writer: ws.writer } : null
      },
      changed: () => this.applySettings()
    })
    this.ledger.onChange((state) => hooks.emit('sources:ledgerChanged', state))
    this.manager = new WorkspaceManager({
      userDataDir: hooks.userDataDir,
      global: () => this.loadGlobal(),
      onChange: (view) => {
        hooks.emitWorkspace(view)
        this.auditService?.schedule()
      },
      onLog: (e) => hooks.emitTrace(e.trace_id),
      onExternal: (paths) => void this.engine?.onExternalChange(paths),
      onOpened: async (ws) => {
        this.attachRouter(ws)
        await this.attachEngine(ws)
        await hooks.guestOpen?.(ws)
      },
      onClosing: async (ws) => {
        hooks.guestClose?.()
        this.sourcesService?.dispose()
        this.sourcesService = null
        this.auditService?.dispose()
        this.auditService = null
        await this.engine?.dispose()
        clearSearchCache(ws.root)
        this.previewText = null
        this.engine = null
        this.detachRouter()
      }
    })
  }

  get currentRouter(): ProviderRouter | null {
    return this.router
  }

  private setStatus(next: ProviderStatus): void {
    this.status = next
    this.hooks.emitProviders(next)
  }

  private async loadGlobal() {
    const loaded = await this.globals.load()
    this.globalErrors = loaded.errors
    return loaded.config
  }

  /** R-PROV-17: Settings changed something; rebuild the open project's config and router. */
  private settingsSeq = 0
  private async applySettings(): Promise<void> {
    const seq = ++this.settingsSeq
    const global = await this.loadGlobal()
    const ws = this.manager.current
    if (!ws || seq !== this.settingsSeq) return
    await ws.reloadConfig(global)
    // The workspace was switched, or a newer reload started, while this one was reading: it is not this one's to apply.
    if (this.manager.current !== ws || seq !== this.settingsSeq) return
    const usage = this.router?.usage
    this.detachRouter()
    this.attachRouter(ws, usage)
  }

  private attachRouter(ws: Workspace, usage?: Map<string, TaskCacheStats>): void {
    const env = this.hooks.env ?? loginShellEnv
    const providers = createProviders(ws.config, env, this.keys)
    this.router = new ProviderRouter({
      config: ws.config,
      providers,
      cacheScope: ws.root,
      ...(usage ? { usage } : {}),
      logger: ws.logger,
      onCircuitChange: (circuit) => this.setStatus({ ...this.status, circuit })
    })
    const models: Record<string, string> = {}
    for (const route of Object.values(ws.config.routing)) if (route && !models[route.provider]) models[route.provider] = route.model
    const pending: ProviderHealth[] = [...providers.values()].map((p) => ({ id: p.id, type: p.type, ok: null }))
    this.setStatus({ providers: pending, circuit: { open: false }, configErrors: [...this.globalErrors, ...ws.configErrors], models })
    void this.recheck()
  }

  private async attachEngine(ws: Workspace): Promise<void> {
    const emit = this.hooks.emit.bind(this.hooks)
    const engine = new LearningEngine({
      root: ws.root,
      writer: ws.writer,
      config: ws.config,
      logger: ws.logger,
      router: () => this.router,
      env: () => (this.hooks.env ?? loginShellEnv)(),
      ...(this.hooks.search ? { search: this.hooks.search.bind(this.hooks) } : {}),
      ...(this.hooks.trashItem ? { trash: this.hooks.trashItem.bind(this.hooks) } : {}),
      events: {
        queue: (items) => emit('queue:changed', items),
        ingest: (statuses) => emit('ingest:changed', statuses),
        session: (view) => emit('session:changed', view),
        delta: (d) => emit('chat:delta', d),
        compiler: (state) => emit('compiler:changed', state),
        notice: (n) => emit('notice', n),
        indexed: () => void ws.refresh()
      }
    })
    await engine.init()
    this.engine = engine
    this.auditService = new AuditService({
      root: ws.root,
      writer: ws.writer,
      router: () => this.router,
      ledger: () => this.ledger.state().entries,
      logger: ws.logger
    })
    this.sourcesService = new SourcesService({
      root: ws.root,
      writer: ws.writer,
      ledger: this.ledger,
      emitLinks: (payload) => emit('sources:linksProgress', payload),
      saveRaw: (name, bytes) => saveFetchedRaw(ws.root, ws.writer, name, bytes)
    })
  }

  /** Start background watchers that live as long as the app (the global ledger). */
  start(): Promise<void> {
    return this.ledger.watch()
  }

  audit(): AuditService {
    if (!this.auditService) throw new Error('No workspace is open')
    return this.auditService
  }

  /** R-BRIEF-01 / R-BRIEF-02 */
  brief() {
    const ws = this.workspace()
    const ledger = () => this.ledger.state().entries
    // The audit of the workspace this brief was opened in: after a switch it must not answer for another project.
    const audit = this.auditService
    const auditCurrent = async (id: string) => (audit ? (await audit.status(id)).current : true)
    return {
      preview: (request: unknown) => buildBrief({ root: ws.root, ledger: ledger(), auditCurrent }, request),
      export: async (request: unknown, hash: string): Promise<{ status: 'saved'; path: string } | { status: 'cancelled' | 'changed' }> => {
        const brief = await buildBrief({ root: ws.root, ledger: ledger(), auditCurrent }, request)
        // The file saved is the text that was previewed; if the project moved on since, say so instead of saving something else.
        if (brief.hash !== hash || this.manager.current !== ws) return { status: 'changed' }
        const path = (await this.hooks.saveBrief?.(brief.markdown)) ?? null
        return path ? { status: 'saved', path } : { status: 'cancelled' }
      }
    }
  }

  /** R-CLM-04: claim documents of the open project. */
  claims() {
    const ws = this.workspace()
    return {
      read: (id: string) => readClaim(ws.root, id),
      draft: (input: unknown) => {
        if (!this.router) throw new Error('No model is configured')
        return draftClaim(ws.root, this.router, input)
      },
      create: (input: unknown) => createClaim(ws.root, ws.writer, input),
      update: (input: unknown) => updateClaim(ws.root, ws.writer, input),
      delete: (input: unknown) => deleteClaim({ root: ws.root, writer: ws.writer, queue: this.learning().queue }, input),
      setStatus: (input: unknown) => setClaimStatus(ws.root, ws.writer, input),
      runRigor: (id: string, confirmEvidence: boolean) => runRigor({ root: ws.root, writer: ws.writer, router: this.router, logger: ws.logger }, id, { confirmEvidence }),
      handleChallenge: (input: unknown) => handleChallenge({ root: ws.root, writer: ws.writer, queue: this.learning().queue, logger: ws.logger }, input),
      markVerified: (input: { id: string; hash: string }) => markRigorVerified({ root: ws.root, writer: ws.writer }, input),
      impacts: (id: string) => readImpacts(ws.root, id),
      acknowledgeImpact: (input: { id: string; hash: string }) => acknowledgeImpact({ root: ws.root, writer: ws.writer }, input)
    }
  }

  sources(): SourcesService {
    if (!this.sourcesService) throw new Error('No workspace is open')
    return this.sourcesService
  }
  ledgerState(): LedgerState {
    return this.ledger.state()
  }
  saveLedger(entries: LedgerEntry[]) {
    return this.ledger.save(entries)
  }

  /** The engine of the open workspace; IPC calls fail clearly when none is open. */
  learning(): LearningEngine {
    if (!this.engine) throw new Error('No workspace is open')
    return this.engine
  }

  async pickAndImport(): Promise<ImportResult> {
    const paths = (await this.hooks.pickFiles?.()) ?? []
    return paths.length ? this.learning().importFiles(paths) : { added: [], failed: [] }
  }

  ingestStatus(): IngestStatus[] {
    return this.engine?.pipeline.list() ?? []
  }

  queueItems(): QueueItem[] {
    return this.engine?.queue.all() ?? []
  }

  compilerState(): CompilerState {
    return this.engine?.compiler.state() ?? { state: 'idle' }
  }

  workspace(root?: string) {
    const ws = this.manager.current
    if (!ws || (root !== undefined && root !== ws.root)) throw new Error('Workspace changed')
    return ws
  }
  note(root: string, id: string) {
    return readNote(this.workspace(root).root, id)
  }
  citationsIn(text: string) {
    return resolveCitations(this.workspace().root, text)
  }
  readOutline(source: string) {
    return readSourceOutline(this.workspace().root, source)
  }
  readSource(source: string, chunkId: string) {
    return readSourcePassage(this.workspace().root, source, chunkId)
  }
  search(query: string) {
    return searchWorkspace(this.workspace().root, query)
  }
  reingest(file: string) {
    this.learning().pipeline.enqueue(file, { reingest: true })
  }
  cancelIngest(file: string) {
    this.learning().cancelIngest(file)
  }
  cancelSession(id: string) {
    this.learning().cancel(id)
  }
  async change(root: string, value: unknown) {
    const ws = this.workspace(root)
    const outcome = await change(root, ws.writer, value, this.queueItems())
    if (outcome === 'ok') await ws.refresh()
    return outcome
  }
  async preview(id: string, timeline?: Awaited<ReturnType<typeof listTimeline>>) {
    const ws = this.workspace()
    const entry = (timeline ?? (await listTimeline(ws.root))).find((x) => x.snapshot_id === id)
    if (!entry) return []
    return Promise.all(
      (await restoreChanges(ws.root, entry)).map(async (c) => ({
        file: c.path,
        before: await readFile(join(ws.root, c.path), 'utf8').catch(() => ''),
        after: c.content?.toString() ?? ''
      }))
    )
  }
  async logs() {
    const ws = this.workspace()
    await ws.logger.flush()
    return readLogs(ws.root)
  }
  private previewText: string | null = null
  async browser(input: unknown) {
    return (await this.hooks.browser?.(input)) ?? ''
  }
  async config() {
    await this.hooks.config?.(join(this.workspace().root, CONFIG_FILE))
  }
  feedback(root: string, input: unknown) {
    return feedback(this.workspace(root), input)
  }
  async report(zh: boolean) {
    const ws = this.workspace()
    await ws.logger.flush()
    const events = await readLogs(ws.root, false)
    const timeline = await listTimeline(ws.root)
    for (const e of events) {
      if (e.event !== 'human.feedback' || typeof e.payload.latest_snapshot_id !== 'string') continue
      if (this.manager.current !== ws) throw new Error('Workspace changed')
      const files = await this.preview(e.payload.latest_snapshot_id, timeline).catch(() => [])
      e.payload.comparison = 'snapshot → export'
      e.payload.snapshot_changes = files.length
        ? files.map((f) => ({
            file: f.file,
            lines: diffLines(f.after, f.before)
              .filter((d) => d.added || d.removed)
              .map((d) => ({ op: d.added ? '+' : '-', count: d.count }))
          }))
        : null
    }
    if (this.manager.current !== ws) throw new Error('Workspace changed')
    return (this.previewText = report(events, Date.now(), zh))
  }
  async saveReport() {
    if (!this.previewText) throw new Error('Preview required')
    return (await this.hooks.saveReport?.(this.previewText)) ?? null
  }
  async layout(root: string, model: unknown) {
    const ws = this.manager.current
    if (!ws || ws.root !== root) return
    if (!model || typeof model !== 'object' || JSON.stringify(model).length > 1000000) throw new Error('Invalid layout')
    ws.desktop.layout = model
    await saveState(ws.writer, ws.desktop)
  }

  openSession(id: string): Promise<SessionView> {
    return this.learning().open(id)
  }

  private recheckSeq = 0

  private detachRouter(): void {
    this.router = null
    this.setStatus(EMPTY_STATUS)
  }

  /** R-PROV-07: run all health checks and publish the results. */
  async recheck(fresh = false): Promise<void> {
    const router = this.router
    if (!router) return
    // A re-check the person asked for is when they have just added a key or installed a CLI, so read the login shell again; automatic ones do not restart it.
    if (fresh && !this.hooks.env) resetLoginShellEnv()
    // Of two checks running at once only the one started last may publish: the other may have read the settings before a change.
    const seq = ++this.recheckSeq
    const results = await router.healthCheckAll()
    if (router !== this.router || seq !== this.recheckSeq) return
    // A provider that was down (or newly added) and now answers: audits that failed for lack of one are tried again.
    if (this.status.providers.some((p) => !p.ok && results.get(p.id)?.ok)) this.auditService?.forgetFailures()
    this.setStatus({
      ...this.status,
      providers: this.status.providers.map((p) => {
        const r = results.get(p.id)
        // Rebuilt from this check alone, so an earlier detail or problem cannot linger after the provider recovers.
        return r ? { id: p.id, type: p.type, ok: r.ok, ...(r.detail ? { detail: r.detail } : {}), ...(r.problem ? { problem: r.problem } : {}) } : p
      })
    })
  }

  current(): WorkspaceView | null {
    return this.manager.current?.view() ?? null
  }

  recent(): Promise<RecentWorkspace[]> {
    return this.manager.recent()
  }

  private async openAt(root: string, create: boolean): Promise<OpenResult> {
    try {
      return { status: 'opened', view: await this.manager.open(root, { create }) }
    } catch (e) {
      return { status: 'error', ...openFailure(e) }
    }
  }

  /** Why the workspace that was open last time did not open at start (locked by another window, say); null when nothing went wrong. */
  startupFailure(): { reason: OpenFailure; message: string } | null {
    return this.manager.reopenError ? openFailure(this.manager.reopenError) : null
  }

  async openDialog(kind: 'open' | 'create'): Promise<OpenResult> {
    const root = await this.hooks.pickFolder(kind)
    if (!root) return { status: 'canceled' }
    return this.openAt(root, kind === 'create')
  }

  async openRecent(root: string): Promise<OpenResult> {
    const known = (await this.manager.recent()).some((r) => r.root === root)
    if (!known) return { status: 'error', reason: 'not_recent', message: 'Not in the recent list' }
    return this.openAt(root, false)
  }

  removeRecent(root: string): Promise<void> {
    return this.manager.removeRecent(root)
  }

  providerStatus(): ProviderStatus {
    return this.status
  }

  resume(providerId?: string): void {
    this.router?.resume(providerId)
  }

  async history(): Promise<TimelineEntry[]> {
    const ws = this.manager.current
    return ws ? listTimeline(ws.root, 500) : []
  }

  async restore(snapshotId: string): Promise<void> {
    const ws = this.manager.current
    if (!ws) throw new Error('No workspace is open')
    const engine = this.engine
    await ws.writer.restore(snapshotId)
    if (this.manager.current !== ws) return
    await engine?.reconcileAfterRollback()
    if (this.manager.current !== ws) return
    await ws.refresh()
  }

  uiAction(action: string, detail: Record<string, string | number | boolean>): void {
    this.manager.current?.logger.log('ui.action', { action, ...detail }, { actor: 'user' })
  }

  close(): Promise<void> {
    return this.manager.close()
  }
}

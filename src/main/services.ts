import type { TimelineEntry } from '../shared/schema'
import type { OpenResult } from '../shared/ipc'
import type { ProviderHealth, ProviderStatus, RecentWorkspace, WorkspaceView } from '../shared/workspace'
import { listTimeline } from './history/snapshots'
import { createProviders } from './providers/factory'
import { loginShellEnv } from './providers/login-shell-env'
import { ProviderRouter } from './providers/router'
import { WorkspaceLockedError } from './workspace/lock'
import { WorkspaceManager } from './workspace/manager'
import { FolderNotEmptyError } from './workspace/skeleton'
import type { Workspace } from './workspace/workspace'

export interface ServiceHooks {
  userDataDir: string
  pickFolder(kind: 'open' | 'create'): Promise<string | null>
  showError(title: string, message: string): void
  emitWorkspace(view: WorkspaceView | null): void
  emitProviders(status: ProviderStatus): void
  emitTrace(traceId: string): void
  env?: () => Promise<NodeJS.ProcessEnv>
}

const EMPTY_STATUS: ProviderStatus = { providers: [], circuit: { open: false }, configErrors: [], models: {} }

/** Everything the IPC layer can ask of the app; one workspace and its router at a time. */
export class AppServices {
  readonly manager: WorkspaceManager
  private router: ProviderRouter | null = null
  private status: ProviderStatus = EMPTY_STATUS

  constructor(private readonly hooks: ServiceHooks) {
    this.manager = new WorkspaceManager({
      userDataDir: hooks.userDataDir,
      onChange: (view) => hooks.emitWorkspace(view),
      onLog: (e) => hooks.emitTrace(e.trace_id),
      onOpened: (ws) => this.attachRouter(ws),
      onClosing: () => this.detachRouter()
    })
  }

  get currentRouter(): ProviderRouter | null {
    return this.router
  }

  private setStatus(next: ProviderStatus): void {
    this.status = next
    this.hooks.emitProviders(next)
  }

  private attachRouter(ws: Workspace): void {
    const env = this.hooks.env ?? loginShellEnv
    const providers = createProviders(ws.config, env)
    this.router = new ProviderRouter({
      config: ws.config,
      providers,
      logger: ws.logger,
      onCircuitChange: (circuit) => this.setStatus({ ...this.status, circuit })
    })
    const models: Record<string, string> = {}
    for (const route of Object.values(ws.config.routing)) if (route && !models[route.provider]) models[route.provider] = route.model
    const pending: ProviderHealth[] = [...providers.values()].map((p) => ({ id: p.id, type: p.type, ok: null }))
    this.setStatus({ providers: pending, circuit: { open: false }, configErrors: ws.configErrors, models })
    void this.recheck()
  }

  private detachRouter(): void {
    this.router = null
    this.setStatus(EMPTY_STATUS)
  }

  /** R-PROV-07: run all health checks and publish the results. */
  async recheck(): Promise<void> {
    const router = this.router
    if (!router) return
    const results = await router.healthCheckAll()
    if (router !== this.router) return
    this.setStatus({
      ...this.status,
      providers: this.status.providers.map((p) => {
        const r = results.get(p.id)
        return r ? { ...p, ok: r.ok, ...(r.detail ? { detail: r.detail } : {}), ...(r.problem ? { problem: r.problem } : {}) } : p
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
      const message =
        e instanceof WorkspaceLockedError || e instanceof FolderNotEmptyError ? e.message : `Could not open the workspace: ${(e as Error).message}`
      this.hooks.showError(create ? 'Cannot create workspace' : 'Cannot open workspace', message)
      return { status: 'error', message }
    }
  }

  async openDialog(kind: 'open' | 'create'): Promise<OpenResult> {
    const root = await this.hooks.pickFolder(kind)
    if (!root) return { status: 'canceled' }
    return this.openAt(root, kind === 'create')
  }

  async openRecent(root: string): Promise<OpenResult> {
    const known = (await this.manager.recent()).some((r) => r.root === root)
    if (!known) return { status: 'error', message: 'Not in the recent list' }
    return this.openAt(root, false)
  }

  removeRecent(root: string): Promise<void> {
    return this.manager.removeRecent(root)
  }

  providerStatus(): ProviderStatus {
    return this.status
  }

  resume(): void {
    this.router?.resume()
  }

  async history(): Promise<TimelineEntry[]> {
    const ws = this.manager.current
    return ws ? listTimeline(ws.root) : []
  }

  async restore(snapshotId: string): Promise<void> {
    const ws = this.manager.current
    if (!ws) throw new Error('No workspace is open')
    await ws.writer.restore(snapshotId)
  }

  uiAction(action: string, detail: Record<string, string | number | boolean>): void {
    this.manager.current?.logger.log('ui.action', { action, ...detail }, { actor: 'user' })
  }

  close(): Promise<void> {
    return this.manager.close()
  }
}

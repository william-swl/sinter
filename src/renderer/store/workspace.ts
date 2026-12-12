import { guard, useDrafts } from '../editor/drafts'
import i18n from '../i18n'
import { toast } from './toasts'
import { create } from 'zustand'
import type { OpenResult } from '../../shared/ipc'
import type { ProviderStatus, RecentWorkspace, WorkspaceView } from '../../shared/workspace'

interface WorkspaceState {
  /** False until the first fetch from main completes. */
  ready: boolean
  view: WorkspaceView | null
  recent: RecentWorkspace[]
  providers: ProviderStatus | null
  traceId: string | null
  /** Subscribe to main-process events and load the initial state; returns an unsubscribe function. */
  init(): () => void
  openFolder(): Promise<OpenResult>
  newWorkspace(): Promise<OpenResult>
  openRecent(root: string): Promise<OpenResult>
  removeRecent(root: string): Promise<void>
  resume(): Promise<void>
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const notify = (key: string) => (result: OpenResult) => {
    if (result.status === 'opened') toast({ tone: 'success', title: i18n.t(key) })
    return result
  }
  const refreshRecent = async () => set({ recent: await window.sinter.workspace.recent() })

  return {
    ready: false,
    view: null,
    recent: [],
    providers: null,
    traceId: null,

    init() {
      const api = window.sinter
      const offs = [
        api.on('workspace:changed', (view) => {
          set({ view })
          void refreshRecent()
        }),
        api.on('providers:changed', (providers) => set({ providers })),
        api.on('trace:changed', (traceId) => set({ traceId }))
      ]
      void Promise.all([api.workspace.current(), api.workspace.recent(), api.providers.status()]).then(([view, recent, providers]) =>
        set({ ready: true, view: get().view ?? view, recent, providers })
      )
      return () => offs.forEach((off) => off())
    },

    openFolder: async () =>
      Object.keys(useDrafts.getState().notes).length > 0 && !(await guard())
        ? { status: 'canceled' }
        : window.sinter.workspace.openDialog().then(notify('left.opened')),
    newWorkspace: async () =>
      Object.keys(useDrafts.getState().notes).length > 0 && !(await guard())
        ? { status: 'canceled' }
        : window.sinter.workspace.createDialog().then(notify('left.created')),
    openRecent: async (root) =>
      Object.keys(useDrafts.getState().notes).length > 0 && !(await guard())
        ? { status: 'canceled' }
        : window.sinter.workspace.openRecent(root).then(notify('left.opened')),
    async removeRecent(root) {
      await window.sinter.workspace.removeRecent(root)
      await refreshRecent()
    },
    resume: () => window.sinter.providers.resume()
  }
})

import { guard, hasDrafts } from '../editor/drafts'
import i18n from '../i18n'
import { toast } from './toasts'
import { create } from 'zustand'
import { useLearning } from './learning'
import type { OpenResult } from '../../shared/ipc'
import type { ProviderStatus, RecentWorkspace, WorkspaceView } from '../../shared/workspace'

/** Where the left list remembers which of its sections are folded, per workspace. */
export const foldedKey = (root: string) => 'sinter.left.folded:' + root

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
  resume(providerId?: string): Promise<void>
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  // R-DESK-20: a workspace that could not be opened says why, in the interface language, with what to try.
  const notify = (key: string) => (result: OpenResult) => {
    if (result.status === 'opened') toast({ scope: 'global', tone: 'success', title: i18n.t(key) })
    else if (result.status === 'error')
      toast({ tone: 'warn', title: i18n.t(`left.openFailed.${result.reason}`), detail: result.reason === 'other' ? result.message : result.reason === 'locked_elsewhere' ? `${result.message}. ${i18n.t('left.openFailed.locked_elsewhereHint')}` : i18n.t(`left.openFailed.${result.reason}Hint`) })
    return result
  }
  // One switch at a time: a second click while the first still asks about drafts or waits for the folder dialog does nothing.
  let busy = false
  const switching = async (open: () => Promise<OpenResult>): Promise<OpenResult> => {
    if (busy) return { status: 'canceled' }
    busy = true
    try {
      return hasDrafts() && !(await guard()) ? { status: 'canceled' } : await open()
    } finally {
      busy = false
    }
  }
  const refreshRecent = () =>
    window.sinter.workspace.recent().then(
      (recent) => set({ recent }),
      () => toast({ tone: 'warn', title: i18n.t('left.actionFailed') })
    )
  /** An open that threw (not one that answered "no") is said out loud and leaves things as they were. */
  const failed = (): OpenResult => (toast({ tone: 'warn', title: i18n.t('left.actionFailed') }), { status: 'canceled' })

  return {
    ready: false,
    view: null,
    recent: [],
    providers: null,
    traceId: null,

    init() {
      const api = window.sinter
      // Set once the main process has pushed a workspace (or its absence): what the first reads return is then older.
      let sawWorkspaceEvent = false
      const offs = [
        api.on('workspace:changed', (view) => {
          sawWorkspaceEvent = true
          // Switching straight from one workspace to another no longer passes through "none": what the old one left in the learning store
          // (a tab waiting to be opened, say) is cleared before the new shell mounts and could pick it up.
          const before = get().view
          if (before && view && before.root !== view.root) useLearning.getState().reset()
          set({ view })
          // The recent list only changes when a workspace is opened or left, not on every refresh of the one that is open.
          if (before?.root !== view?.root) void refreshRecent()
        }),
        api.on('providers:changed', (providers) => set({ providers })),
        api.on('trace:changed', (traceId) => set({ traceId }))
      ]
      void Promise.all([api.workspace.current(), api.workspace.recent(), api.providers.status(), api.workspace.startupFailure()]).then(
        ([view, recent, providers, failure]) => {
          // A status the main process already pushed while these were being read is newer than the one just read.
          set({ ready: true, view: sawWorkspaceEvent ? get().view : view, recent, providers: get().providers ?? providers })
          // The workspace of last time did not open (locked by another window, say): the welcome page is not left unexplained.
          if (failure && !get().view) toast({ tone: 'warn', title: i18n.t(`left.openFailed.${failure.reason}`), detail: failure.reason === 'other' ? failure.message : failure.reason === 'locked_elsewhere' ? `${failure.message}. ${i18n.t('left.openFailed.locked_elsewhereHint')}` : i18n.t(`left.openFailed.${failure.reason}Hint`) })
        },
        // A failed first read must not leave the window on its skeleton for good: it opens empty, and says why.
        () => {
          set({ ready: true })
          toast({ tone: 'error', title: i18n.t('left.initFailed') })
        }
      )
      return () => offs.forEach((off) => off())
    },

    openFolder: () => switching(() => window.sinter.workspace.openDialog().then(notify('left.opened'), failed)),
    newWorkspace: () => switching(() => window.sinter.workspace.createDialog().then(notify('left.created'), failed)),
    openRecent: (root) => switching(() => window.sinter.workspace.openRecent(root).then(notify('left.opened'), failed)),
    async removeRecent(root) {
      try {
        await window.sinter.workspace.removeRecent(root)
      } catch {
        toast({ tone: 'warn', title: i18n.t('left.actionFailed') })
        return
      }
      try { localStorage.removeItem(foldedKey(root)) } catch { /* nothing remembered to forget */ }
      await refreshRecent()
    },
    resume: (providerId) => window.sinter.providers.resume(providerId)
  }
})

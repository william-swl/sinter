import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IpcChannel, IpcEvent, type IpcEventName, type SinterApi } from '../shared/ipc'

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
const EVENTS = new Set<string>(Object.values(IpcEvent))

const api: SinterApi = {
  getAppInfo: () => invoke(IpcChannel.getAppInfo),
  setTheme: (source) => invoke(IpcChannel.setTheme, source),
  workspace: {
    current: () => invoke(IpcChannel.workspaceCurrent),
    recent: () => invoke(IpcChannel.workspaceRecent),
    openDialog: () => invoke(IpcChannel.workspaceOpenDialog),
    createDialog: () => invoke(IpcChannel.workspaceCreateDialog),
    openRecent: (root) => invoke(IpcChannel.workspaceOpenRecent, root),
    removeRecent: (root) => invoke(IpcChannel.workspaceRemoveRecent, root)
  },
  providers: {
    status: () => invoke(IpcChannel.providersStatus),
    resume: () => invoke(IpcChannel.providersResume)
  },
  history: {
    list: () => invoke(IpcChannel.historyList),
    restore: (id) => invoke(IpcChannel.historyRestore, id)
  },
  logUiAction: (action, detail) => invoke(IpcChannel.logUiAction, action, detail),
  on: (event: IpcEventName, listener) => {
    if (!EVENTS.has(event)) throw new Error(`Unknown event: ${event}`)
    const wrapped = (_e: IpcRendererEvent, payload: unknown) => listener(payload as never)
    ipcRenderer.on(event, wrapped)
    return () => {
      ipcRenderer.removeListener(event, wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('sinter', api)

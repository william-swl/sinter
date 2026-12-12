import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannel, type SinterApi } from '../shared/ipc'

const api: SinterApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannel.getAppInfo),
  setTheme: (source) => ipcRenderer.invoke(IpcChannel.setTheme, source)
}

contextBridge.exposeInMainWorld('sinter', api)

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IpcChannel, IpcEvent, type IpcEventName, type SinterApi } from '../shared/ipc'

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
const EVENTS = new Set<string>(Object.values(IpcEvent))

const api: SinterApi = {
  dirty: (value) => ipcRenderer.send('desktop:dirty', value),
  canCloseTab: (value) => ipcRenderer.send('desktop:can-close-tab', value),
  exitDecision: (ok) => ipcRenderer.send('desktop:exit-decision', ok),
  getAppInfo: () => invoke(IpcChannel.getAppInfo),
  setTheme: (source) => invoke(IpcChannel.setTheme, source),
  layout: (root, model) => invoke(IpcChannel.layout, root, model),
  readSession: (id) => invoke(IpcChannel.readSession, id),
  cacheStats: () => invoke(IpcChannel.cacheStats),
  desktopState: language => invoke(IpcChannel.desktopState, language),
  focusSession: (id) => invoke(IpcChannel.focusSession, id),
  note: (root, id) => invoke(IpcChannel.note, root, id),
  change: (root, value) => invoke(IpcChannel.change, root, value),
  preview: (id) => invoke(IpcChannel.preview, id),
  logs: () => invoke(IpcChannel.logs),
  feedback: (root, input) => invoke(IpcChannel.feedback, root, input),
  report: (zh) => invoke(IpcChannel.report, zh),
  saveReport: () => invoke(IpcChannel.saveReport),
  config: () => invoke(IpcChannel.config),
  browser: (input) => invoke(IpcChannel.browser, input),
  workspace: {
    current: () => invoke(IpcChannel.workspaceCurrent),
    startupFailure: () => invoke(IpcChannel.workspaceStartupFailure),
    recent: () => invoke(IpcChannel.workspaceRecent),
    openDialog: () => invoke(IpcChannel.workspaceOpenDialog),
    createDialog: () => invoke(IpcChannel.workspaceCreateDialog),
    openRecent: (root) => invoke(IpcChannel.workspaceOpenRecent, root),
    removeRecent: (root) => invoke(IpcChannel.workspaceRemoveRecent, root),
    search: (query) => invoke(IpcChannel.workspaceSearch, query)
  },
  providers: {
    status: () => invoke(IpcChannel.providersStatus),
    resume: (providerId) => invoke(IpcChannel.providersResume, providerId),
    recheck: () => invoke(IpcChannel.providersRecheck)
  },
  history: {
    list: () => invoke(IpcChannel.historyList),
    restore: (id) => invoke(IpcChannel.historyRestore, id)
  },
  logUiAction: (action, detail) => invoke(IpcChannel.logUiAction, action, detail),
  ingest: {
    pick: () => invoke(IpcChannel.ingestPick),
    // Sandboxed renderers no longer see File.path; webUtils resolves the dropped file's path.
    importFiles: (files) => invoke(IpcChannel.ingestImport, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    file: (path) => invoke(IpcChannel.ingestFile, path),
    reingest: (path) => invoke(IpcChannel.ingestReingest, path),
    cancel: (path) => invoke(IpcChannel.ingestCancel, path),
    delete: (path) => invoke(IpcChannel.ingestDelete, path),
    status: () => invoke(IpcChannel.ingestStatus)
  },
  source: {
    read: (source, chunkId) => invoke(IpcChannel.sourceRead, source, chunkId),
    outline: (source) => invoke(IpcChannel.sourceOutline, source),
    citations: (text) => invoke(IpcChannel.sourceCitations, text)
  },
  brief: {
    preview: (request) => invoke(IpcChannel.briefPreview, request),
    export: (request, hash) => invoke(IpcChannel.briefExport, request, hash)
  },
  audit: {
    status: (id) => invoke(IpcChannel.auditStatus, id),
    run: (id) => invoke(IpcChannel.auditRun, id)
  },
  claims: {
    read: (id) => invoke(IpcChannel.claimRead, id),
    draft: (input) => invoke(IpcChannel.claimDraft, input),
    create: (input) => invoke(IpcChannel.claimCreate, input),
    delete: (input) => invoke(IpcChannel.claimDelete, input),
    update: (input) => invoke(IpcChannel.claimUpdate, input),
    setStatus: (input) => invoke(IpcChannel.claimStatus, input),
    runRigor: (id, confirmEvidence) => invoke(IpcChannel.claimRigor, id, confirmEvidence),
    handleChallenge: (input) => invoke(IpcChannel.claimChallenge, input),
    markVerified: (input) => invoke(IpcChannel.claimVerified, input),
    impacts: (id) => invoke(IpcChannel.claimImpacts, id),
    acknowledgeImpact: (input) => invoke(IpcChannel.claimAckImpact, input)
  },
  sources: {
    ledger: () => invoke(IpcChannel.sourcesLedger),
    saveLedger: (entries) => invoke(IpcChannel.sourcesSaveLedger, entries),
    info: (file) => invoke(IpcChannel.sourcesInfo, file),
    setJudgement: (file, patch) => invoke(IpcChannel.sourcesSetJudgement, file, patch),
    links: (file) => invoke(IpcChannel.sourcesLinks, file),
    fetchLinks: (file, urls) => invoke(IpcChannel.sourcesFetchLinks, file, urls),
    linkResults: (file) => invoke(IpcChannel.sourcesLinkResults, file),
    cancelLinks: (file) => invoke(IpcChannel.sourcesCancelLinks, file)
  },
  queue: {
    list: () => invoke(IpcChannel.queueList),
    setFlags: (id, flags) => invoke(IpcChannel.queueFlags, id, flags),
    confirm: (id) => invoke(IpcChannel.queueConfirm, id),
    reject: (id) => invoke(IpcChannel.queueReject, id),
    explore: (id) => invoke(IpcChannel.queueExplore, id),
    add: (question, conceptId) => invoke(IpcChannel.queueAdd, question, conceptId),
    setConcept: (id, conceptId) => invoke(IpcChannel.queueSetConcept, id, conceptId),
    reword: (id, question) => invoke(IpcChannel.queueReword, id, question),
    delete: (id) => invoke(IpcChannel.queueDelete, id)
  },
  settings: {
    get: () => invoke(IpcChannel.settingsGet),
    saveProvider: (input) => invoke(IpcChannel.settingsSaveProvider, input),
    removeProvider: (id) => invoke(IpcChannel.settingsRemoveProvider, id),
    setRoute: (input) => invoke(IpcChannel.settingsSetRoute, input),
    test: (input) => invoke(IpcChannel.settingsTest, input),
    refreshModels: (id) => invoke(IpcChannel.settingsRefreshModels, id),
    detectClis: (fresh) => invoke(IpcChannel.settingsDetectClis, fresh),
    useShared: () => invoke(IpcChannel.settingsUseShared)
  },
  session: {
    open: (id) => invoke(IpcChannel.sessionOpen, id),
    send: (id, text, attachment) => invoke(IpcChannel.sessionSend, id, text, attachment),
    retry: (id) => invoke(IpcChannel.sessionRetry, id),
    rewind: (id, messageId, text) => (text === undefined ? invoke(IpcChannel.sessionRewind, id, messageId) : invoke(IpcChannel.sessionRewind, id, messageId, text)),
    cancel: (id) => invoke(IpcChannel.sessionCancel, id),
    setSources: (id, picks, reroute) => invoke(IpcChannel.sessionSetSources, id, picks, reroute),
    rename: (id, title) => invoke(IpcChannel.sessionRename, id, title),
    delete: (id) => invoke(IpcChannel.sessionDelete, id),
    queueBubble: (id, messageId, index) => invoke(IpcChannel.sessionQueueBubble, id, messageId, index),
    queueSelection: (id, text) => invoke(IpcChannel.sessionQueueSelection, id, text)
  },
  compiler: {
    state: () => invoke(IpcChannel.compilerState),
    flush: () => invoke(IpcChannel.compilerFlush),
    skip: () => invoke(IpcChannel.compilerSkip)
  },
  framework: {
    refresh: () => invoke(IpcChannel.frameworkRefresh)
  },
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

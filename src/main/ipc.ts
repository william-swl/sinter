import { isAbsolute } from 'node:path'
import { IpcChannel, isThemeSource, WINDOW_BACKGROUND, type AppInfo, type ThemeSource } from '../shared/ipc'
import { LedgerFileSchema } from '../shared/sources'
import type { AppServices } from './services'

export interface IpcDeps {
  version: string
  platform: string
  nativeTheme: { themeSource: ThemeSource; readonly shouldUseDarkColors: boolean }
  desktopState(zh: boolean): boolean
  setWindowBackground(color: string): void
  services: Pick<
    AppServices,
    | 'layout'
    | 'note'
    | 'change'
    | 'preview'
    | 'logs'
    | 'feedback'
    | 'report'
    | 'saveReport'
    | 'config'
    | 'browser'
    | 'current'
    | 'startupFailure'
    | 'recent'
    | 'openDialog'
    | 'openRecent'
    | 'removeRecent'
    | 'search'
    | 'providerStatus'
    | 'resume'
    | 'recheck'
    | 'history'
    | 'restore'
    | 'uiAction'
    | 'learning'
    | 'pickAndImport'
    | 'ingestStatus'
    | 'queueItems'
    | 'compilerState'
    | 'openSession'
    | 'readSource'
    | 'readOutline'
    | 'citationsIn'
    | 'sources'
    | 'claims'
    | 'audit'
    | 'brief'
    | 'ledgerState'
    | 'saveLedger'
    | 'reingest'
    | 'cancelSession'
    | 'cancelIngest'
    | 'settings'
  >
}

const TARGET_ID = /^(cl|c)_[0-9A-Za-z_-]{1,60}$/
const CLAIM_ID = /^cl_[0-9A-Za-z]+$/
const SNAPSHOT_ID = /^snap_[0-9A-HJKMNP-TV-Z]{26}$/
const QUESTION_ID = /^q_[0-9a-z]{26}$/
const SESSION_ID = /^sess_[0-9A-HJKMNP-TV-Z]{26}$/
const MESSAGE_ID = /^m_[0-9a-z]{26}$/
const MAX_TEXT = 20000
/** A concept or claim page whose citations are checked can be much longer than a chat message. */
const MAX_DOCUMENT_TEXT = 200_000
const MAX_FILES = 50

// Renderer input is untrusted: every handler validates before acting.
function absolutePath(value: unknown): string {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('Expected an absolute path')
  return value
}

function matching(value: unknown, re: RegExp, what: string): string {
  if (typeof value !== 'string' || !re.test(value)) throw new Error(`Invalid ${what}`)
  return value
}

function text(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid text')
  return value
}

/** A concept id, or null / absent for “no concept”; whether it exists is checked by the engine. */
function optionalConcept(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error('Invalid concept id')
  return value
}

function sourcePicks(value: unknown): { source: string; chunkId: string }[] {
  if (!Array.isArray(value) || value.length > 5) throw new Error('Invalid passages')
  return value.map((p) => {
    const v = p as { source?: unknown; chunkId?: unknown }
    if (typeof v.source !== 'string') throw new Error('Invalid passage')
    return { source: rawFile(v.source), chunkId: chunkId(v.chunkId) }
  })
}

function rawFile(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('raw/') || value === 'raw/' || /[\\\0]/.test(value) || value.split('/').includes('..')) throw new Error('Invalid raw file')
  return value
}

function chunkId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}_-]{1,80}$/u.test(value)) throw new Error('Invalid chunk id')
  return value
}

function uiDetail(value: unknown): Record<string, string | number | boolean> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid ui action detail')
  const entries = Object.entries(value).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
  if (entries.length > 20) throw new Error('Too many ui action fields')
  return Object.fromEntries(entries.map(([k, v]) => [k.slice(0, 64), typeof v === 'string' ? v.slice(0, 500) : v]))
}

export function createIpcHandlers(deps: IpcDeps) {
  const s = deps.services
  return {
    [IpcChannel.getAppInfo]: (): AppInfo => ({ version: deps.version, platform: deps.platform }),
    [IpcChannel.setTheme]: (source: unknown): void => {
      if (!isThemeSource(source)) throw new Error(`Invalid theme source: ${String(source)}`)
      deps.nativeTheme.themeSource = source
      deps.setWindowBackground(WINDOW_BACKGROUND[deps.nativeTheme.shouldUseDarkColors ? 'dark' : 'light'])
    },
    [IpcChannel.layout]: (root: unknown, model: unknown) => s.layout(absolutePath(root), model),
    [IpcChannel.settingsGet]: () => s.settings.get(),
    [IpcChannel.settingsSaveProvider]: (input: unknown) => s.settings.saveProvider(input),
    [IpcChannel.settingsRemoveProvider]: (id: unknown) => s.settings.removeProvider(matching(id, /^[a-z][a-z0-9_]{0,31}$/, 'provider id')),
    [IpcChannel.settingsSetRoute]: (input: unknown) => s.settings.setRoute(input),
    [IpcChannel.settingsUseShared]: () => s.settings.useSharedSettings(),
    [IpcChannel.settingsDetectClis]: (fresh: unknown) => s.settings.detectClis(fresh === true),
    [IpcChannel.settingsTest]: (input: unknown) => s.settings.test(input),
    [IpcChannel.settingsRefreshModels]: (id: unknown) => s.settings.refreshModels(matching(id, /^[a-z][a-z0-9_]{0,31}$/, 'provider id')),
    [IpcChannel.cacheStats]: () => s.learning().cacheStats(),
    [IpcChannel.readSession]: (id: unknown) => s.learning().view(matching(id, SESSION_ID, 'session id')),
    [IpcChannel.desktopState]: (language: unknown) => {
      if (language !== 'en' && language !== 'zh') throw new Error('Invalid language')
      return deps.desktopState(language === 'zh')
    },
    [IpcChannel.focusSession]: (id: unknown) => s.learning().focus(id === null ? null : matching(id, SESSION_ID, 'session id')),
    [IpcChannel.note]: (root: unknown, id: unknown) => s.note(absolutePath(root), text(id)),
    [IpcChannel.change]: (root: unknown, value: unknown) => s.change(absolutePath(root), value),
    [IpcChannel.preview]: (id: unknown) => s.preview(matching(id, SNAPSHOT_ID, 'snapshot id')),
    [IpcChannel.logs]: () => s.logs(),
    [IpcChannel.feedback]: (root: unknown, input: unknown) => s.feedback(absolutePath(root), input),
    [IpcChannel.report]: (zh: unknown) => s.report(zh === true),
    [IpcChannel.saveReport]: () => s.saveReport(),
    [IpcChannel.config]: () => s.config(),
    [IpcChannel.browser]: (input: unknown) => s.browser(input),
    [IpcChannel.workspaceCurrent]: () => s.current(),
    [IpcChannel.workspaceStartupFailure]: () => s.startupFailure(),
    [IpcChannel.workspaceRecent]: () => s.recent(),
    [IpcChannel.workspaceOpenDialog]: () => s.openDialog('open'),
    [IpcChannel.workspaceCreateDialog]: () => s.openDialog('create'),
    [IpcChannel.workspaceOpenRecent]: (root: unknown) => s.openRecent(absolutePath(root)),
    [IpcChannel.workspaceSearch]: (query: unknown) => s.search(text(query).slice(0, 200)),
    [IpcChannel.workspaceRemoveRecent]: (root: unknown) => s.removeRecent(absolutePath(root)),
    [IpcChannel.providersStatus]: () => s.providerStatus(),
    [IpcChannel.providersResume]: (id?: unknown) => s.resume(id === undefined ? undefined : matching(id, /^[a-z][a-z0-9_]{0,31}$/, 'provider id')),
    [IpcChannel.providersRecheck]: () => s.recheck(true),
    [IpcChannel.historyList]: () => s.history(),
    [IpcChannel.historyRestore]: (id: unknown) => s.restore(matching(id, SNAPSHOT_ID, 'snapshot id')),
    [IpcChannel.logUiAction]: (action: unknown, detail: unknown) => {
      if (typeof action !== 'string' || !action || action.length > 100) throw new Error('Invalid ui action')
      s.uiAction(action, uiDetail(detail))
    },
    [IpcChannel.ingestPick]: () => s.pickAndImport(),
    [IpcChannel.ingestImport]: (paths: unknown) => {
      if (!Array.isArray(paths) || paths.length > MAX_FILES) throw new Error('Invalid file list')
      return s.learning().importFiles(paths.map(absolutePath))
    },
    [IpcChannel.ingestFile]: (file: unknown) => s.learning().ingest(rawFile(file)),
    [IpcChannel.ingestDelete]: (file: unknown) => s.learning().deleteRaw(rawFile(file)),
    [IpcChannel.ingestCancel]: (file: unknown) => s.cancelIngest(rawFile(file)),
    [IpcChannel.ingestReingest]: (file: unknown) => s.reingest(rawFile(file)),
    [IpcChannel.ingestStatus]: () => s.ingestStatus(),
    [IpcChannel.sourceCitations]: (body: unknown) => s.citationsIn(text(body, MAX_DOCUMENT_TEXT)),
    [IpcChannel.sourceOutline]: (source: unknown) => s.readOutline(rawFile(source)),
    [IpcChannel.sourceRead]: (source: unknown, id: unknown) => s.readSource(rawFile(source), chunkId(id)),
    [IpcChannel.briefPreview]: (request: unknown) => s.brief().preview(request),
    [IpcChannel.briefExport]: (request: unknown, hash: unknown) => {
      if (typeof hash !== 'string' || hash.length > 64) throw new Error('Invalid brief hash')
      return s.brief().export(request, hash)
    },
    [IpcChannel.auditStatus]: (id: unknown) => s.audit().status(matching(id, TARGET_ID, 'target id')),
    [IpcChannel.auditRun]: (id: unknown) => s.audit().audit(matching(id, TARGET_ID, 'target id'), true),
    [IpcChannel.claimRead]: (id: unknown) => s.claims().read(matching(id, CLAIM_ID, 'claim id')),
    [IpcChannel.claimDraft]: (input: unknown) => s.claims().draft(input),
    [IpcChannel.claimCreate]: (input: unknown) => s.claims().create(input),
    [IpcChannel.claimDelete]: (input: unknown) => s.claims().delete(input),
    [IpcChannel.claimUpdate]: (input: unknown) => s.claims().update(input),
    [IpcChannel.claimStatus]: (input: unknown) => s.claims().setStatus(input),
    [IpcChannel.claimRigor]: (id: unknown, confirm?: unknown) => s.claims().runRigor(matching(id, CLAIM_ID, 'claim id'), confirm === true),
    [IpcChannel.claimChallenge]: (input: unknown) => s.claims().handleChallenge(input),
    [IpcChannel.claimImpacts]: (id: unknown) => s.claims().impacts(matching(id, CLAIM_ID, 'claim id')),
    [IpcChannel.claimAckImpact]: (input: unknown) => {
      const v = input as { id?: unknown; hash?: unknown }
      if (typeof v?.hash !== 'string') throw new Error('Invalid request')
      return s.claims().acknowledgeImpact({ id: matching(v.id, CLAIM_ID, 'claim id'), hash: v.hash })
    },
    [IpcChannel.claimVerified]: (input: unknown) => {
      const v = input as { id?: unknown; hash?: unknown }
      if (typeof v?.hash !== 'string') throw new Error('Invalid request')
      return s.claims().markVerified({ id: matching(v.id, CLAIM_ID, 'claim id'), hash: v.hash })
    },
    [IpcChannel.sourcesLedger]: () => s.ledgerState(),
    [IpcChannel.sourcesSaveLedger]: (entries: unknown) => {
      if (!Array.isArray(entries) || entries.length > 500) throw new Error('Invalid ledger')
      return s.saveLedger(LedgerFileSchema.parse({ sources: entries }).sources)
    },
    [IpcChannel.sourcesInfo]: (file: unknown) => s.sources().info(rawFile(file)),
    [IpcChannel.sourcesSetJudgement]: (file: unknown, patch: unknown) => s.sources().setJudgement(rawFile(file), patch),
    [IpcChannel.sourcesLinks]: (file: unknown) => s.sources().links(rawFile(file)),
    [IpcChannel.sourcesFetchLinks]: (file: unknown, urls: unknown) => {
      if (!Array.isArray(urls) || urls.length > 200 || urls.some((u) => typeof u !== 'string' || u.length > 2048)) throw new Error('Invalid link list')
      return s.sources().fetchLinks(rawFile(file), urls as string[])
    },
    [IpcChannel.sourcesLinkResults]: (file: unknown) => s.sources().linkResults(rawFile(file)),
    [IpcChannel.sourcesCancelLinks]: (file?: unknown) => s.sources().cancelLinks(file === undefined ? undefined : rawFile(file)),
    [IpcChannel.queueList]: () => s.queueItems(),
    [IpcChannel.queueFlags]: (id: unknown, flags: unknown) => {
      const f = (flags ?? {}) as { pinned?: unknown; archived?: unknown }
      const clean: { pinned?: boolean; archived?: boolean } = {}
      if (typeof f.pinned === 'boolean') clean.pinned = f.pinned
      if (typeof f.archived === 'boolean') clean.archived = f.archived
      return s.learning().setFlags(matching(id, QUESTION_ID, 'question id'), clean)
    },
    [IpcChannel.queueConfirm]: (id: unknown) => s.learning().confirm(matching(id, QUESTION_ID, 'question id')),
    [IpcChannel.queueReject]: (id: unknown) => s.learning().reject(matching(id, QUESTION_ID, 'question id')),
    [IpcChannel.queueReword]: (id: unknown, question: unknown) => s.learning().rewordQuestion(matching(id, QUESTION_ID, 'question id'), text(question)),
    [IpcChannel.queueDelete]: (id: unknown) => s.learning().deleteQuestion(matching(id, QUESTION_ID, 'question id')),
    [IpcChannel.queueAdd]: (question: unknown, conceptId?: unknown) => s.learning().addQuestion(text(question), optionalConcept(conceptId)),
    [IpcChannel.queueSetConcept]: (id: unknown, conceptId: unknown) => s.learning().setQuestionConcept(matching(id, QUESTION_ID, 'question id'), optionalConcept(conceptId)),
    [IpcChannel.queueExplore]: (id: unknown) => s.learning().startFromQuestion(matching(id, QUESTION_ID, 'question id')),
    [IpcChannel.sessionOpen]: (id: unknown) => s.openSession(matching(id, SESSION_ID, 'session id')),
    [IpcChannel.sessionSend]: (id: unknown, input: unknown, attachment?: unknown) => {
      const key = matching(id, SESSION_ID, 'session id')
      return attachment === undefined ? s.learning().send(key, text(input)) : s.learning().send(key, text(input), text(attachment))
    },
    [IpcChannel.sessionRewind]: (id: unknown, messageId: unknown, input?: unknown) =>
      s.learning().rewind(matching(id, SESSION_ID, 'session id'), matching(messageId, MESSAGE_ID, 'message id'), input === undefined ? undefined : text(input)),
    [IpcChannel.sessionRetry]: (id: unknown) => s.learning().retry(matching(id, SESSION_ID, 'session id')),
    [IpcChannel.sessionRename]: (id: unknown, title: unknown) => s.learning().renameSession(matching(id, SESSION_ID, 'session id'), text(title)),
    [IpcChannel.sessionSetSources]: (id: unknown, picks: unknown, reroute?: unknown) => s.learning().setSessionSources(matching(id, SESSION_ID, 'session id'), sourcePicks(picks), reroute === true),
    [IpcChannel.sessionDelete]: (id: unknown) => s.learning().deleteSession(matching(id, SESSION_ID, 'session id')),
    [IpcChannel.sessionCancel]: (id: unknown) => s.cancelSession(matching(id, SESSION_ID, 'session id')),
    [IpcChannel.sessionQueueBubble]: (id: unknown, messageId: unknown, index: unknown) => {
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 10) throw new Error('Invalid bubble index')
      return s.learning().queueBubble(matching(id, SESSION_ID, 'session id'), matching(messageId, MESSAGE_ID, 'message id'), index)
    },
    [IpcChannel.sessionQueueSelection]: (id: unknown, selection: unknown) =>
      s.learning().queueSelection(matching(id, SESSION_ID, 'session id'), text(selection)),
    [IpcChannel.compilerState]: () => s.compilerState(),
    [IpcChannel.compilerFlush]: () => s.learning().compileNow(),
    [IpcChannel.compilerSkip]: () => s.learning().skipCompile(),
    [IpcChannel.frameworkRefresh]: () => s.learning().refreshFramework()
  }
}

export type IpcHandlers = ReturnType<typeof createIpcHandlers>

export function registerIpcHandlers(
  ipcMain: { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void },
  handlers: IpcHandlers,
  trusted?: (event: unknown) => boolean
): void {
  for (const [channel, handler] of Object.entries(handlers) as [string, (...args: unknown[]) => unknown][]) {
    ipcMain.handle(channel, (event, ...args) => {
      if (trusted && !trusted(event)) throw new Error('Invalid sender')
      return handler(...args)
    })
  }
}

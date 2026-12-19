// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createIpcHandlers, registerIpcHandlers, type IpcDeps } from '../../src/main/ipc'
import { IpcChannel, WINDOW_BACKGROUND, type ThemeSource } from '../../src/shared/ipc'

const engine = {
  importFiles: vi.fn(async () => []),
  ingest: vi.fn(),
  setFlags: vi.fn(async () => undefined),
  confirm: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  startFromQuestion: vi.fn(async () => ({})),
  send: vi.fn(async () => ({})),
  retry: vi.fn(async () => undefined),
  cancel: vi.fn(),
  queueBubble: vi.fn(async () => ({})),
  queueSelection: vi.fn(async () => null),
  compileNow: vi.fn()
}

const sourcesApi = {
  info: vi.fn(async () => ({})),
  setJudgement: vi.fn(async () => ({})),
  links: vi.fn(async () => []),
  fetchLinks: vi.fn(async () => []),
  cancelLinks: vi.fn(),
  linkResults: vi.fn(() => [])
}

const briefApi = { preview: vi.fn(async () => ({})), export: vi.fn(async () => ({ status: 'saved' })) }
const auditApi = { status: vi.fn(async () => ({})), audit: vi.fn(async () => 'done') }
const claimsApi = { impacts: vi.fn(async () => []), acknowledgeImpact: vi.fn(async () => 'ok'), runRigor: vi.fn(async () => ({ outcome: 'done' })), handleChallenge: vi.fn(async () => 'ok'), markVerified: vi.fn(async () => 'ok'), draft: vi.fn(async () => ({})), read: vi.fn(async () => ({})), create: vi.fn(async () => ({})), update: vi.fn(async () => 'ok'), setStatus: vi.fn(async () => 'ok') }

function fakeServices(): IpcDeps['services'] {
  return {
    claims: vi.fn(() => claimsApi as never),
    audit: vi.fn(() => auditApi as never),
    brief: vi.fn(() => briefApi as never),
    sources: vi.fn(() => sourcesApi as never),
    ledgerState: vi.fn(() => ({ entries: [], problem: null, path: 'p' })),
    saveLedger: vi.fn(async () => undefined),
    learning: vi.fn(() => engine as never),
    pickAndImport: vi.fn(async () => ({ added: [], failed: [] })),
    ingestStatus: vi.fn(() => []),
    queueItems: vi.fn(() => []),
    compilerState: vi.fn(() => ({ state: 'idle' as const })),
    openSession: vi.fn(async () => ({}) as never),
    readSource: vi.fn(async () => ({}) as never),
    reingest: vi.fn(),
    cancelSession: vi.fn(),
    layout: vi.fn(),
    note: vi.fn(),
    change: vi.fn(),
    preview: vi.fn(),
    logs: vi.fn(),
    feedback: vi.fn(),
    report: vi.fn(),
    saveReport: vi.fn(),
    config: vi.fn(),
    browser: vi.fn(),
    current: vi.fn(() => null),
    startupFailure: vi.fn(() => null),
    recent: vi.fn(async () => []),
    openDialog: vi.fn(async () => ({ status: 'canceled' as const })),
    openRecent: vi.fn(async () => ({ status: 'canceled' as const })),
    removeRecent: vi.fn(async () => undefined),
    search: vi.fn(async () => []),
    settings: {} as never,
    cancelIngest: vi.fn(),
    readOutline: vi.fn(),
    recheck: vi.fn(),
    citationsIn: vi.fn(),
    providerStatus: vi.fn(() => ({ providers: [], circuit: { open: false }, configErrors: [], models: {} })),
    resume: vi.fn(),
    history: vi.fn(async () => []),
    restore: vi.fn(async () => undefined),
    uiAction: vi.fn()
  }
}

function setup(systemDark = true) {
  const nativeTheme = {
    themeSource: 'system' as ThemeSource,
    get shouldUseDarkColors() {
      return this.themeSource === 'system' ? systemDark : this.themeSource === 'dark'
    }
  }
  const setWindowBackground = vi.fn()
  const services = fakeServices()
  const handlers = createIpcHandlers({ version: '1.2.3', platform: 'darwin', nativeTheme, setWindowBackground, desktopState: () => false, services })
  return { handlers, nativeTheme, setWindowBackground, services }
}

describe('IPC handlers', () => {
  it('app:getInfo returns version and platform', () => {
    const { handlers } = setup()
    expect(handlers[IpcChannel.getAppInfo]()).toEqual({ version: '1.2.3', platform: 'darwin' })
  })

  it.each<[ThemeSource, boolean, string]>([
    ['light', true, WINDOW_BACKGROUND.light],
    ['dark', false, WINDOW_BACKGROUND.dark],
    ['system', false, WINDOW_BACKGROUND.light],
    ['system', true, WINDOW_BACKGROUND.dark]
  ])('theme:set %s (system dark=%s) syncs native theme and window background', (source, systemDark, bg) => {
    const { handlers, nativeTheme, setWindowBackground } = setup(systemDark)
    handlers[IpcChannel.setTheme](source)
    expect(nativeTheme.themeSource).toBe(source)
    expect(setWindowBackground).toHaveBeenCalledWith(bg)
  })

  it('theme:set rejects values outside the contract', () => {
    const { handlers, nativeTheme } = setup()
    expect(() => handlers[IpcChannel.setTheme]('purple')).toThrow(/Invalid theme source/)
    expect(nativeTheme.themeSource).toBe('system')
  })

  it('workspace handlers delegate and validate paths', async () => {
    const { handlers, services } = setup()
    await handlers[IpcChannel.workspaceOpenDialog]()
    await handlers[IpcChannel.workspaceCreateDialog]()
    expect(services.openDialog).toHaveBeenNthCalledWith(1, 'open')
    expect(services.openDialog).toHaveBeenNthCalledWith(2, 'create')
    await handlers[IpcChannel.workspaceOpenRecent]('/Users/me/ws')
    expect(services.openRecent).toHaveBeenCalledWith('/Users/me/ws')
    expect(() => handlers[IpcChannel.workspaceOpenRecent]('relative/path')).toThrow('Expected an absolute path')
    expect(() => handlers[IpcChannel.workspaceRemoveRecent](42)).toThrow('Expected an absolute path')
  })

  it('history:restore only accepts snapshot ids', async () => {
    const { handlers, services } = setup()
    await handlers[IpcChannel.historyRestore]('snap_01JFX9A2K8M4ABCDEFGHJKMNPQ')
    expect(services.restore).toHaveBeenCalledWith('snap_01JFX9A2K8M4ABCDEFGHJKMNPQ')
    expect(() => handlers[IpcChannel.historyRestore]('../../etc/passwd')).toThrow('Invalid snapshot id')
  })

  it('log:uiAction keeps only small scalar fields', () => {
    const { handlers, services } = setup()
    handlers[IpcChannel.logUiAction]('pane.focus', { pane: 'left', n: 1, nested: { x: 1 } })
    expect(services.uiAction).toHaveBeenCalledWith('pane.focus', { pane: 'left', n: 1 })
    expect(() => handlers[IpcChannel.logUiAction]('', {})).toThrow('Invalid ui action')
    expect(() => handlers[IpcChannel.logUiAction]('x', ['a'])).toThrow('Invalid ui action detail')
  })

  it('learning handlers validate ids, raw paths, text and bubble indexes', async () => {
    const { handlers, services } = setup()
    const q = 'q_01jfx9a2k8m4abcdefghjkmnpq'
    const sess = 'sess_01JFX9A2K8M4ABCDEFGHJKMNPQ'
    const msg = 'm_01jfx9a2k8m4abcdefghjkmnpq'
    await handlers[IpcChannel.queueExplore](q)
    expect(engine.startFromQuestion).toHaveBeenCalledWith(q)
    expect(() => handlers[IpcChannel.queueConfirm]('q_bad')).toThrow('Invalid question id')
    await handlers[IpcChannel.queueFlags](q, { pinned: true, archived: 'yes', evil: 1 })
    expect(engine.setFlags).toHaveBeenCalledWith(q, { pinned: true })
    await handlers[IpcChannel.sessionSend](sess, '/q hi')
    expect(engine.send).toHaveBeenCalledWith(sess, '/q hi')
    expect(() => handlers[IpcChannel.sessionSend](sess, 'x'.repeat(20001))).toThrow('Invalid text')
    expect(() => handlers[IpcChannel.sessionOpen]('sess_../../x')).toThrow('Invalid session id')
    await handlers[IpcChannel.sessionQueueBubble](sess, msg, 1)
    expect(engine.queueBubble).toHaveBeenCalledWith(sess, msg, 1)
    expect(() => handlers[IpcChannel.sessionQueueBubble](sess, msg, -1)).toThrow('Invalid bubble index')
    handlers[IpcChannel.ingestFile]('raw/paper.pdf')
    expect(engine.ingest).toHaveBeenCalledWith('raw/paper.pdf')
    expect(() => handlers[IpcChannel.ingestFile]('raw/../concepts/a.md')).toThrow('Invalid raw file')
    expect(() => handlers[IpcChannel.ingestFile]('concepts/a.md')).toThrow('Invalid raw file')
    expect(() => handlers[IpcChannel.ingestImport](['relative.pdf'])).toThrow('Expected an absolute path')
    expect(() => handlers[IpcChannel.ingestImport](Array(51).fill('/a.pdf'))).toThrow('Invalid file list')
    handlers[IpcChannel.ingestReingest]('raw/my paper.pdf')
    expect(services.reingest).toHaveBeenCalledWith('raw/my paper.pdf')
    expect(() => handlers[IpcChannel.ingestReingest]('raw/../secret')).toThrow('Invalid raw file')
    await handlers[IpcChannel.sourceRead]('raw/my paper.pdf', 'p3_chunk2')
    expect(services.readSource).toHaveBeenCalledWith('raw/my paper.pdf', 'p3_chunk2')
    expect(() => handlers[IpcChannel.sourceRead]('raw/paper.pdf', '../chunk')).toThrow('Invalid chunk id')
    // A sheet named in Chinese gives a chunk id in Chinese; a long page may be cited in full.
    await handlers[IpcChannel.sourceRead]('raw/data.xlsx', '销售数据_chunk1')
    expect(services.readSource).toHaveBeenLastCalledWith('raw/data.xlsx', '销售数据_chunk1')
    expect(() => handlers[IpcChannel.sourceRead]('raw/data.xlsx', 'a/b')).toThrow('Invalid chunk id')
    await handlers[IpcChannel.sourceCitations]('x'.repeat(100_000))
    expect(() => handlers[IpcChannel.sourceCitations]('x'.repeat(200_001))).toThrow('Invalid text')
    await handlers[IpcChannel.briefPreview]({ concepts: [], claims: ['cl_1'], zh: false })
    expect(briefApi.preview).toHaveBeenCalledWith({ concepts: [], claims: ['cl_1'], zh: false })
    await handlers[IpcChannel.briefExport]({ concepts: [], claims: [], zh: true }, 'abcd1234abcd1234')
    expect(briefApi.export).toHaveBeenCalledWith({ concepts: [], claims: [], zh: true }, 'abcd1234abcd1234')
    expect(() => handlers[IpcChannel.briefExport]({}, 42)).toThrow('Invalid brief hash')
    await handlers[IpcChannel.auditStatus]('cl_01ABC')
    expect(auditApi.status).toHaveBeenCalledWith('cl_01ABC')
    await handlers[IpcChannel.auditRun]('c_01ABC')
    expect(auditApi.audit).toHaveBeenCalledWith('c_01ABC', true)
    expect(() => handlers[IpcChannel.auditRun]('../etc')).toThrow('Invalid target id')
    await handlers[IpcChannel.claimRigor]('cl_01ABC', true)
    expect(claimsApi.runRigor).toHaveBeenCalledWith('cl_01ABC', true)
    await handlers[IpcChannel.claimRigor]('cl_01ABC')
    expect(claimsApi.runRigor).toHaveBeenLastCalledWith('cl_01ABC', false)
    expect(() => handlers[IpcChannel.claimRigor]('c_1')).toThrow('Invalid claim id')
    await handlers[IpcChannel.claimChallenge]({ id: 'cl_1' })
    expect(claimsApi.handleChallenge).toHaveBeenCalledWith({ id: 'cl_1' })
    await handlers[IpcChannel.claimVerified]({ id: 'cl_01ABC', hash: 'h' })
    expect(claimsApi.markVerified).toHaveBeenCalledWith({ id: 'cl_01ABC', hash: 'h' })
    expect(() => handlers[IpcChannel.claimVerified]({ id: 'cl_01ABC' })).toThrow('Invalid request')
    await handlers[IpcChannel.claimImpacts]('cl_01ABC')
    expect(claimsApi.impacts).toHaveBeenCalledWith('cl_01ABC')
    await handlers[IpcChannel.claimAckImpact]({ id: 'cl_01ABC', hash: 'h' })
    expect(claimsApi.acknowledgeImpact).toHaveBeenCalledWith({ id: 'cl_01ABC', hash: 'h' })
    expect(() => handlers[IpcChannel.claimAckImpact]({ id: 'bad', hash: 'h' })).toThrow('Invalid claim id')
    await handlers[IpcChannel.claimRead]('cl_01ABC')
    expect(claimsApi.read).toHaveBeenCalledWith('cl_01ABC')
    expect(() => handlers[IpcChannel.claimRead]('c_01')).toThrow('Invalid claim id')
    expect(() => handlers[IpcChannel.claimRead]('cl_../x')).toThrow('Invalid claim id')
    await handlers[IpcChannel.claimDraft]({ origin: 'command', text: 'x' })
    expect(claimsApi.draft).toHaveBeenCalledWith({ origin: 'command', text: 'x' })
    await handlers[IpcChannel.claimCreate]({ title: 't' })
    expect(claimsApi.create).toHaveBeenCalledWith({ title: 't' })
    await handlers[IpcChannel.claimUpdate]({ id: 'cl_1' })
    await handlers[IpcChannel.claimStatus]({ id: 'cl_1' })
    expect(claimsApi.update).toHaveBeenCalled()
    expect(claimsApi.setStatus).toHaveBeenCalled()
    expect(handlers[IpcChannel.sourcesLedger]()).toEqual({ entries: [], problem: null, path: 'p' })
    await handlers[IpcChannel.sourcesSaveLedger]([{ match: 'nature.com', tier: 'primary' }])
    expect(services.saveLedger).toHaveBeenCalledWith([{ match: 'nature.com', tier: 'primary', domains: [] }])
    expect(() => handlers[IpcChannel.sourcesSaveLedger]([{ match: 'x', tier: 'platinum' }])).toThrow()
    expect(() => handlers[IpcChannel.sourcesSaveLedger]('nope')).toThrow('Invalid ledger')
    expect(() => handlers[IpcChannel.sourcesSaveLedger](Array(501).fill({ match: 'a.com', tier: 'primary' }))).toThrow('Invalid ledger')
    await handlers[IpcChannel.sourcesInfo]('raw/report.md')
    expect(sourcesApi.info).toHaveBeenCalledWith('raw/report.md')
    expect(() => handlers[IpcChannel.sourcesInfo]('../secret')).toThrow('Invalid raw file')
    await handlers[IpcChannel.sourcesSetJudgement]('raw/report.md', { tier: 'secondary' })
    expect(sourcesApi.setJudgement).toHaveBeenCalledWith('raw/report.md', { tier: 'secondary' })
    expect(() => handlers[IpcChannel.sourcesSetJudgement]('concepts/a.md', {})).toThrow('Invalid raw file')
    await handlers[IpcChannel.sourcesLinks]('raw/report.md')
    expect(sourcesApi.links).toHaveBeenCalledWith('raw/report.md')
    await handlers[IpcChannel.sourcesFetchLinks]('raw/report.md', ['https://a.example/1'])
    expect(sourcesApi.fetchLinks).toHaveBeenCalledWith('raw/report.md', ['https://a.example/1'])
    expect(() => handlers[IpcChannel.sourcesFetchLinks]('raw/report.md', [1])).toThrow('Invalid link list')
    expect(() => handlers[IpcChannel.sourcesFetchLinks]('raw/report.md', Array(201).fill('https://a.example'))).toThrow('Invalid link list')
    expect(() => handlers[IpcChannel.sourcesFetchLinks]('raw/report.md', ['https://a.example/' + 'x'.repeat(2100)])).toThrow('Invalid link list')
    await handlers[IpcChannel.sourcesLinkResults]('raw/report.md')
    expect(sourcesApi.linkResults).toHaveBeenCalledWith('raw/report.md')
    expect(() => handlers[IpcChannel.sourcesLinkResults]('../x')).toThrow()
    handlers[IpcChannel.sourcesCancelLinks]()
    expect(sourcesApi.cancelLinks).toHaveBeenCalledWith(undefined)
    handlers[IpcChannel.sourcesCancelLinks]('raw/report.md')
    expect(sourcesApi.cancelLinks).toHaveBeenLastCalledWith('raw/report.md')
    handlers[IpcChannel.sessionCancel](sess)
    expect(services.cancelSession).toHaveBeenCalledWith(sess)
    expect(() => handlers[IpcChannel.sessionCancel]('sess_bad')).toThrow('Invalid session id')
  })

  it('registers every channel on ipcMain', () => {
    const { handlers } = setup()
    const handle = vi.fn()
    registerIpcHandlers({ handle }, handlers)
    expect(handle.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(IpcChannel).sort())
  })
})

// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createIpcHandlers, registerIpcHandlers, type IpcDeps } from '../../src/main/ipc'
import { IpcChannel, WINDOW_BACKGROUND, type ThemeSource } from '../../src/shared/ipc'

function fakeServices(): IpcDeps['services'] {
  return {
    current: vi.fn(() => null),
    recent: vi.fn(async () => []),
    openDialog: vi.fn(async () => ({ status: 'canceled' as const })),
    openRecent: vi.fn(async () => ({ status: 'canceled' as const })),
    removeRecent: vi.fn(async () => undefined),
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
  const handlers = createIpcHandlers({ version: '1.2.3', platform: 'darwin', nativeTheme, setWindowBackground, services })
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

  it('registers every channel on ipcMain', () => {
    const { handlers } = setup()
    const handle = vi.fn()
    registerIpcHandlers({ handle }, handlers)
    expect(handle.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(IpcChannel).sort())
  })
})

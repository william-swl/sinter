// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createIpcHandlers, registerIpcHandlers } from '../../src/main/ipc'
import { IpcChannel, WINDOW_BACKGROUND, type ThemeSource } from '../../src/shared/ipc'

function setup(systemDark = true) {
  const nativeTheme = {
    themeSource: 'system' as ThemeSource,
    get shouldUseDarkColors() {
      return this.themeSource === 'system' ? systemDark : this.themeSource === 'dark'
    }
  }
  const setWindowBackground = vi.fn()
  const handlers = createIpcHandlers({ version: '1.2.3', platform: 'darwin', nativeTheme, setWindowBackground })
  return { handlers, nativeTheme, setWindowBackground }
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

  it('registers every channel on ipcMain', () => {
    const { handlers } = setup()
    const handle = vi.fn()
    registerIpcHandlers({ handle }, handlers)
    expect(handle.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(IpcChannel).sort())
  })
})

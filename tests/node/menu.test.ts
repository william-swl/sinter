// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CLOSE_TAB_EVENT, menuTemplate } from '../../src/main/menu'

describe('application menu', () => {
  it('[R-DESK-09] ⌘W closes the tab through the page and ⇧⌘W closes the window, so the menu cannot swallow ⌘W', () => {
    const closeTab = vi.fn()
    const template = menuTemplate({ isMac: true, name: 'Sinter', dev: false, closeTab })
    const file = template.find((m) => m.label === 'File')!
    const items = file.submenu as { label?: string; accelerator?: string; role?: string; click?: () => void }[]
    const tab = items.find((i) => i.accelerator === 'CmdOrCtrl+W')!
    expect(tab.label).toBe('Close Tab')
    tab.click?.()
    expect(closeTab).toHaveBeenCalledTimes(1)
    expect(items.find((i) => i.role === 'close')).toMatchObject({ accelerator: 'Shift+CmdOrCtrl+W' })
    // No other entry claims ⌘W.
    expect(JSON.stringify(template).match(/"CmdOrCtrl\+W"/g)).toHaveLength(1)
    expect(CLOSE_TAB_EVENT).toBe('desktop:closeTab')
  })

  it('[R-DESK-09] the usual system entries stay: app menu on a Mac, edit and window menus, developer tools only when not packaged', () => {
    const mac = menuTemplate({ isMac: true, name: 'Sinter', dev: false, closeTab: () => {} })
    expect(mac[0]).toMatchObject({ role: 'appMenu' })
    expect(mac.some((m) => m.role === 'editMenu')).toBe(true)
    expect(mac.some((m) => m.role === 'windowMenu')).toBe(true)
    const view = (dev: boolean) => (menuTemplate({ isMac: false, name: 'Sinter', dev, closeTab: () => {} }).find((m) => m.label === 'View')!.submenu as { role?: string }[]).map((i) => i.role)
    expect(view(false)).not.toContain('toggleDevTools')
    expect(view(true)).toContain('toggleDevTools')
    expect(menuTemplate({ isMac: false, name: 'Sinter', dev: false, closeTab: () => {} })[0]).not.toMatchObject({ role: 'appMenu' })
  })
})

it('[R-DESK-09] localizes file and view commands and dispatches open', () => {
  const command = vi.fn()
  const template = menuTemplate({ isMac: false, name: 'Sinter', dev: false, closeTab: vi.fn(), zh: true, command })
  const items = template.find(m => m.label === '文件')!.submenu as { accelerator?: string; click?: () => void }[]
  items.find(m => m.accelerator === 'CmdOrCtrl+O')!.click?.()
  expect(command).toHaveBeenCalledWith('open')
  expect(JSON.stringify(template)).toContain('zoomIn')
})

it('[R-DESK-ROOT] rejects unreachable bounds and preserves a visible secondary display', async () => {
  const { restoreWindow } = await import('../../src/main/window-state')
  const saved = { x: -1300, y: 40, width: 1200, height: 800, maximized: true }
  expect(restoreWindow(saved, () => ({ x: 0, y: 0, width: 1400, height: 900 }))).toBeNull()
  expect(restoreWindow(saved, () => ({ x: -1400, y: 0, width: 1400, height: 900 }))).toEqual(saved)
})

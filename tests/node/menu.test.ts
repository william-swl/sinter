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

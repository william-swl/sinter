import type { MenuItemConstructorOptions } from 'electron'

export const CLOSE_TAB_EVENT = 'desktop:closeTab'

/**
 * R-DESK-09: the application menu. The system default makes ⌘W close the window; here ⌘W closes the current tab
 * (through the page, so unsaved text is asked about first) and ⇧⌘W closes the window. The accelerators live in the
 * menu because the menu sees the key before the page does.
 */
export function menuTemplate(opts: { isMac: boolean; name: string; dev: boolean; closeTab: () => void }): MenuItemConstructorOptions[] {
  const file: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: opts.closeTab },
      { label: 'Close Window', accelerator: 'Shift+CmdOrCtrl+W', role: 'close' },
      ...(opts.isMac ? [] : ([{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[]))
    ]
  }
  return [
    ...(opts.isMac ? ([{ label: opts.name, role: 'appMenu' }] as MenuItemConstructorOptions[]) : []),
    file,
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(opts.dev ? ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]) : [])] },
    { role: 'windowMenu' }
  ]
}

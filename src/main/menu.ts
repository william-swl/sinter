import en from '../renderer/i18n/locales/en.json'
import zh from '../renderer/i18n/locales/zh.json'
import type { IpcEventPayloads } from '../shared/ipc'
import type { MenuItemConstructorOptions } from 'electron'

export const CLOSE_TAB_EVENT = 'desktop:closeTab'

/**
 * R-DESK-09: the application menu. The system default makes ⌘W close the window; here ⌘W closes the current tab
 * (through the page, so unsaved text is asked about first) and ⇧⌘W closes the window. The accelerators live in the
 * menu because the menu sees the key before the page does.
 */
export function menuTemplate(opts: { isMac: boolean; name: string; dev: boolean; closeTab: () => void; canCloseTab?: boolean; zh?: boolean; command?: (command: IpcEventPayloads['desktop:menuCommand']) => void }): MenuItemConstructorOptions[] {
  const t = (opts.zh ? zh : en).nativeMenu
  const file: MenuItemConstructorOptions = {
    label: t.file,
    submenu: [
      { label: t.open, accelerator: 'CmdOrCtrl+O', click: () => opts.command?.('open') },
      { label: t.create, click: () => opts.command?.('create') },
      { label: t.settings, accelerator: 'CmdOrCtrl+,', click: () => opts.command?.('settings') },
      { type: 'separator' },
      { label: t.tab, accelerator: 'CmdOrCtrl+W', enabled: opts.canCloseTab !== false, click: opts.closeTab },
      { label: t.window, accelerator: 'Shift+CmdOrCtrl+W', role: 'close' },
      ...(opts.isMac ? [] : ([{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[]))
    ]
  }
  return [
    ...(opts.isMac ? ([{ label: opts.name, role: 'appMenu' }] as MenuItemConstructorOptions[]) : []),
    file,
    { role: 'editMenu' },
    { label: t.view, submenu: [
      // Hint only: the page keeps ⌘B for bold inside text fields, so the menu must not claim the key.
      { label: t.left, accelerator: 'CmdOrCtrl+B', registerAccelerator: false, click: () => opts.command?.('left') },
      { label: t.right, accelerator: 'Shift+CmdOrCtrl+B', registerAccelerator: false, click: () => opts.command?.('right') },
      { type: 'separator' },
      { label: t.zoomIn, role: 'zoomIn' },
      { label: t.zoomOut, role: 'zoomOut' },
      { label: t.resetZoom, role: 'resetZoom' },
      { label: t.fullscreen, role: 'togglefullscreen' }, ...(opts.dev ? ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]) : [])] },
    { role: 'windowMenu' }
  ]
}

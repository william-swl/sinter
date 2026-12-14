/**
 * R-DESK-21: the ⌘ shortcuts the page listens for itself. Focus inside the embedded browser never reaches the page, so the
 * browser view forwards exactly these (the page replays them). ⌘W and ⇧⌘W are not here: the application menu owns them and
 * sees the key first (R-DESK-09). ⌘J is the browser's own "queue the selection".
 */
export const FORWARDED_SHORTCUTS = ['k', 'shift+f', 'shift+z', '1', '2', '3', 'o', 'b', '\\', ','] as const

/** The shortcut name of a key press with ⌘ held, or null when the browser view should keep it. */
export function forwardedShortcut(input: { meta: boolean; shift: boolean; alt?: boolean; control?: boolean; key: string }): string | null {
  if (!input.meta || input.alt || input.control) return null
  const name = (input.shift ? 'shift+' : '') + input.key.toLowerCase()
  return (FORWARDED_SHORTCUTS as readonly string[]).includes(name) ? name : null
}

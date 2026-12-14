/**
 * R-DESK-21: the ⌘ shortcuts the page listens for itself. Focus inside the embedded browser never reaches the page, so the
 * browser view forwards exactly these (the page replays them). ⌘W and ⇧⌘W are not here: the application menu owns them and
 * sees the key first (R-DESK-09). ⌘J is the browser's own "queue the selection".
 */
export const FORWARDED_SHORTCUTS = ['k', 'shift+f', 'shift+z', '1', '2', '3', 'o', 'b', '\\', ','] as const

/** R-DESK-21: whether this is a Mac. */
export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform ?? '')
}

/** R-DESK-21: the main modifier — ⌘ on a Mac, Ctrl everywhere else; the other one does not count, so a Mac keeps its own Ctrl shortcuts (⌃K in a text box) and Windows its Windows key. */
export function isMod(e: { metaKey: boolean; ctrlKey: boolean }, mac: boolean = isMacPlatform()): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/** The shortcut name of a key press with the main modifier held, or null when the browser view should keep it. */
export function forwardedShortcut(input: { meta: boolean; shift: boolean; alt?: boolean; control?: boolean; key: string }, mac: boolean = isMacPlatform()): string | null {
  if (!isMod({ metaKey: input.meta, ctrlKey: input.control ?? false }, mac) || input.alt) return null
  const name = (input.shift ? 'shift+' : '') + input.key.toLowerCase()
  return (FORWARDED_SHORTCUTS as readonly string[]).includes(name) ? name : null
}

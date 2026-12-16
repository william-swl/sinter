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

const MAC_KEYS: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥' }
const OTHER_KEYS: Record<string, string> = { mod: 'Ctrl', shift: 'Shift', alt: 'Alt' }

/** R-DESK-21: how a shortcut is written on this system — `mod+shift+f` is ⌘⇧F on a Mac and Ctrl+Shift+F elsewhere. */
export function formatShortcut(keys: string, mac: boolean = isMacPlatform()): string {
  const parts = keys.split('+')
  const names = parts.map((p) => (mac ? MAC_KEYS : OTHER_KEYS)[p.toLowerCase()] ?? (p.length === 1 ? p.toUpperCase() : p))
  return mac ? names.join('') : names.join('+')
}

/** R-DESK-21: the main modifier plus one key, e.g. `modLabel('K')` is ⌘K or Ctrl+K. */
export const modLabel = (key: string, mac: boolean = isMacPlatform()): string => formatShortcut(`mod+${key}`, mac)

export function browserShortcut(input: Parameters<typeof forwardedShortcut>[0] & { type: string }, mac: boolean): string | null {
  if (input.type !== 'keyDown') return null
  if (!input.shift && !input.alt && input.key.toLowerCase() === 'j' && isMod({ metaKey: input.meta, ctrlKey: !!input.control }, mac)) return 'queue'
  return forwardedShortcut(input, mac)
}

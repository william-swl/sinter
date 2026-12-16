import { describe, expect, it } from 'vitest'
import { FORWARDED_SHORTCUTS, formatShortcut, forwardedShortcut, isMod, modLabel } from '../../src/shared/shortcuts'

describe('shortcuts the embedded browser hands back to the page', () => {
  it('[R-DESK-21] forwards the page-level ⌘ shortcuts, including the sidebar toggle and settings, and nothing else', () => {
    const key = (k: string, shift = false) => forwardedShortcut({ meta: true, shift, key: k }, true)
    expect(['k', '1', '2', '3', 'o', 'b', '\\', ','].map((k) => key(k))).toEqual(['k', '1', '2', '3', 'o', 'b', '\\', ','])
    expect(key('F', true)).toBe('shift+f')
    expect(key('Z', true)).toBe('shift+z')
    for (const k of ['c', 'v', 'a', 'w', 'j', 'r']) expect(key(k)).toBeNull()
    expect(key('w', true)).toBeNull()
    expect(forwardedShortcut({ meta: false, shift: false, key: 'k' }, true)).toBeNull()
    expect(forwardedShortcut({ meta: true, shift: false, alt: true, key: 'k' }, true)).toBeNull()
    expect(FORWARDED_SHORTCUTS).toContain('b')
  })

  it('[R-DESK-21] the main modifier is ⌘ on a Mac and Ctrl elsewhere, and the other one does not count', () => {
    expect(isMod({ metaKey: true, ctrlKey: false }, true)).toBe(true)
    expect(isMod({ metaKey: false, ctrlKey: true }, true)).toBe(false)
    expect(isMod({ metaKey: true, ctrlKey: true }, true)).toBe(false)
    expect(isMod({ metaKey: false, ctrlKey: true }, false)).toBe(true)
    expect(isMod({ metaKey: true, ctrlKey: false }, false)).toBe(false)
    expect(forwardedShortcut({ meta: false, control: true, shift: false, key: 'b' }, false)).toBe('b')
    expect(forwardedShortcut({ meta: true, control: false, shift: false, key: 'b' }, false)).toBeNull()
    expect(forwardedShortcut({ meta: false, control: true, shift: false, key: 'b' }, true)).toBeNull()
  })
})

describe('how shortcuts are written', () => {
  it('[R-DESK-21] ⌘ and ⇧ on a Mac, Ctrl+ and Shift+ elsewhere', () => {
    expect(modLabel('K', true)).toBe('⌘K')
    expect(modLabel('k', false)).toBe('Ctrl+K')
    expect(formatShortcut('mod+shift+f', true)).toBe('⌘⇧F')
    expect(formatShortcut('mod+shift+f', false)).toBe('Ctrl+Shift+F')
    expect(modLabel(',', false)).toBe('Ctrl+,')
  })
})

it('[R-DESK-21] routes browser Ctrl+J locally and Ctrl+K to the shell', async () => {
  const { browserShortcut } = await import('../../src/shared/shortcuts')
  const input = { type: 'keyDown', meta: false, shift: false, control: true, key: 'j' }
  expect(browserShortcut(input, false)).toBe('queue')
  expect(browserShortcut({ ...input, key: 'k' }, false)).toBe('k')
  expect(browserShortcut({ ...input, type: 'keyUp' }, false)).toBeNull()
  expect(browserShortcut(input, true)).toBeNull()
})

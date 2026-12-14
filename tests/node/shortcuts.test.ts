import { describe, expect, it } from 'vitest'
import { FORWARDED_SHORTCUTS, forwardedShortcut } from '../../src/shared/shortcuts'

describe('shortcuts the embedded browser hands back to the page', () => {
  it('[R-DESK-21] forwards the page-level ⌘ shortcuts, including the sidebar toggle and settings, and nothing else', () => {
    const key = (k: string, shift = false) => forwardedShortcut({ meta: true, shift, key: k })
    expect(['k', '1', '2', '3', 'o', 'b', '\\', ','].map((k) => key(k))).toEqual(['k', '1', '2', '3', 'o', 'b', '\\', ','])
    expect(key('F', true)).toBe('shift+f')
    expect(key('Z', true)).toBe('shift+z')
    for (const k of ['c', 'v', 'a', 'w', 'j', 'r']) expect(key(k)).toBeNull()
    expect(key('w', true)).toBeNull()
    expect(forwardedShortcut({ meta: false, shift: false, key: 'k' })).toBeNull()
    expect(forwardedShortcut({ meta: true, shift: false, alt: true, key: 'k' })).toBeNull()
    expect(FORWARDED_SHORTCUTS).toContain('b')
  })
})

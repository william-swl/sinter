import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { initTheme, readThemeSource, resolveTheme, THEME_STORAGE_KEY, useTheme } from '../../src/renderer/theme'

const setSystemDark = (dark: boolean) =>
  (window as unknown as { __setSystemDark: (d: boolean) => void }).__setSystemDark(dark)

describe('resolveTheme', () => {
  it.each([
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark']
  ] as const)('%s with system dark=%s → %s', (source, systemDark, expected) => {
    expect(resolveTheme(source, systemDark)).toBe(expected)
  })
})

describe('theme persistence', () => {
  it('follows the system when nothing is stored', () => {
    expect(readThemeSource()).toBe('system')
    setSystemDark(false)
    initTheme()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.sinter.setTheme).toHaveBeenCalledWith('system')
  })

  it('restores an explicit stored choice over the system preference', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    setSystemDark(true)
    initTheme()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.sinter.setTheme).toHaveBeenCalledWith('light')
  })

  it('ignores an unknown stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    expect(readThemeSource()).toBe('system')
  })
})

describe('useTheme', () => {
  it('reacts to OS appearance changes while following the system', () => {
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('dark')
    act(() => setSystemDark(false))
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('toggling stores the opposite theme explicitly and syncs the window', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.toggleTheme())
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(window.sinter.setTheme).toHaveBeenLastCalledWith('light')

    // An explicit choice no longer follows the OS.
    act(() => setSystemDark(true))
    expect(result.current.theme).toBe('light')
  })

  it('toggling back onto what the system shows returns to following the system', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.toggleTheme())
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    act(() => result.current.toggleTheme())
    expect(result.current.theme).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(window.sinter.setTheme).toHaveBeenLastCalledWith('system')
    act(() => setSystemDark(false))
    expect(result.current.theme).toBe('light')
  })
})

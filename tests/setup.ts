import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { createFakeSinter } from './renderer/fake-sinter'

// jsdom lacks these browser APIs; give deterministic stand-ins.
if (typeof window !== 'undefined') {
  // The app is developed and tested as on a Mac: ⌘ is the main modifier (isMod, R-DESK-21).
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
  let prefersDark = true
  const listeners = new Set<(e: MediaQueryListEvent) => void>()

  const matchMedia = (query: string): MediaQueryList => {
    const evaluate = () =>
      query.includes('prefers-color-scheme: dark') ? prefersDark : query.includes('max-width') ? window.innerWidth <= 1023 : false
    return {
      get matches() {
        return evaluate()
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false
    } as unknown as MediaQueryList
  }

  Object.defineProperty(window, 'matchMedia', { writable: true, value: matchMedia })

  /** Test helper: flip the OS appearance and notify subscribers. */
  ;(window as unknown as { __setSystemDark: (dark: boolean) => void }).__setSystemDark = (dark) => {
    prefersDark = dark
    listeners.forEach((cb) => cb({ matches: dark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent))
  }

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'ResizeObserver', { writable: true, value: ResizeObserverStub })

  beforeEach(() => {
    prefersDark = true
    listeners.clear()
    localStorage.clear()
    delete document.documentElement.dataset.theme
    window.sinter = createFakeSinter()
  })

  afterEach(() => cleanup())
}

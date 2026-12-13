import { create } from 'zustand'

/** Lets the top bar ask the ⌘K overlay host to open one of its dialogs (e.g. the research brief). */
export const useOverlayRequest = create<{ request: string | null; ask(mode: string): void; clear(): void }>((set) => ({
  request: null,
  ask: (mode) => set({ request: mode }),
  clear: () => set({ request: null })
}))

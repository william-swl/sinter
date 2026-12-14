import { create } from 'zustand'

/** The "new concept" dialog: open or not, and which concept it starts under (R-DESK-14). */
export const useNewConcept = create<{ open: boolean; parent: string; show(parent?: string): void; close(): void }>((set) => ({
  open: false,
  parent: 'root',
  show: (parent = 'root') => set({ open: true, parent }),
  close: () => set({ open: false })
}))

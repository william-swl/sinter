import { create } from 'zustand'

/** What the "new concept" dialog starts with: a title and the sources the concept leans on (R-DESK-14). */
export interface ConceptPreset {
  title?: string
  related?: string[]
}

/** The "new concept" dialog: open or not, which concept it starts under, and an optional preset. */
export const useNewConcept = create<{ open: boolean; parent: string; preset: ConceptPreset; show(parent?: string, preset?: ConceptPreset): void; close(): void }>((set) => ({
  open: false,
  parent: 'root',
  preset: {},
  show: (parent = 'root', preset = {}) => set({ open: true, parent, preset }),
  close: () => set({ open: false, parent: 'root', preset: {} })
}))

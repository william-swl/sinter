import { create } from 'zustand'

/** Whether the Settings dialog is showing (R-PROV-17); `ask` counts the requests, so naming the same task again still counts; `task` is a model task whose route row the dialog scrolls to and highlights. */
export const useSettingsDialog = create<{ open: boolean; task: string | null; ask: number; show(task?: string): void; hide(): void }>((set) => ({
  open: false,
  task: null,
  ask: 0,
  show: (task) => set((s) => ({ open: true, task: task ?? null, ask: s.ask + 1 })),
  hide: () => set({ open: false, task: null })
}))

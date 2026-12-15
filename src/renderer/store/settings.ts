import { create } from 'zustand'

/** Whether the Settings dialog is showing (R-PROV-17); `task` is a model task whose route row the dialog scrolls to and highlights. */
export const useSettingsDialog = create<{ open: boolean; task: string | null; show(task?: string): void; hide(): void }>((set) => ({
  open: false,
  task: null,
  show: (task) => set({ open: true, task: task ?? null }),
  hide: () => set({ open: false, task: null })
}))

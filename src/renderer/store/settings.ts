import { create } from 'zustand'

/** Whether the Settings dialog is showing (R-PROV-17); `ask` counts the requests, so naming the same task again still counts; `task` is a model task whose route row the dialog scrolls to and highlights. */
export const useSettingsDialog = create<{ open: boolean; task: string | null; pipeline: boolean; ask: number; show(task?: string, tab?: 'pipeline'): void; hide(): void }>((set) => ({
  open: false,
  task: null,
  pipeline: false,
  ask: 0,
  // `tab: 'pipeline'` brings the AI pipeline page forward even when the dialog is already open on another one.
  show: (task, tab) => set((s) => ({ open: true, task: task ?? null, pipeline: tab === 'pipeline', ask: s.ask + 1 })),
  hide: () => set({ open: false, task: null, pipeline: false })
}))

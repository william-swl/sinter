import { create } from 'zustand'

/** Whether the Settings dialog is showing (R-PROV-17). */
export const useSettingsDialog = create<{ open: boolean; show(): void; hide(): void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false })
}))

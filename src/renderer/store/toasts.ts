import { create } from 'zustand'

export interface Toast {
  scope?: 'workspace' | 'global'
  id: number
  title: string
  detail?: string
  tone: 'accent' | 'success' | 'warn' | 'error'
  action?: { label: string; run: () => void }
}

interface ToastState {
  toasts: Toast[]
  push(toast: Omit<Toast, 'id'>): number
  dismiss(id: number): void
}

let nextId = 1

export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  push(toast) {
    const id = nextId++
    set((s) => {
      const toasts = s.toasts.filter(t => t.title !== toast.title || t.detail !== toast.detail || t.tone !== toast.tone || (t.scope ?? 'workspace') !== (toast.scope ?? 'workspace'))
      if (toasts.length >= 4) {
        const index = toasts.findIndex(t => t.tone !== 'error' && t.tone !== 'warn')
        toasts.splice(Math.max(0, index), 1)
      }
      return { toasts: [...toasts, { ...toast, id }] }
    })
    return id
  },
  dismiss(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  }
}))

export const toast = (t: Omit<Toast, 'id'>) => useToasts.getState().push(t)

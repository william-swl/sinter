import { create } from 'zustand'

export interface Toast {
  scope?: 'workspace' | 'global'
  id: number
  title: string
  detail?: string
  tone: 'accent' | 'success' | 'warn' | 'error'
  action?: { label: string; run: () => void }
  /** How many times this same message has been raised while it was still showing. */
  count?: number
}

interface ToastState {
  toasts: Toast[]
  push(toast: Omit<Toast, 'id'>): number
  dismiss(id: number): void
}

let nextId = 1
const MAX_SHOWN = 4
/** Errors are never dropped to make room for a calmer message; the stack may grow this far before the oldest goes. */
const MAX_ERRORS = 6

export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  push(toast) {
    const scope = (x: { scope?: Toast['scope'] }) => x.scope ?? 'workspace'
    const loud = (x: { tone: Toast['tone'] }) => x.tone === 'error' || x.tone === 'warn'
    let id = nextId
    set((s) => {
      // The same message again keeps its card (so a hover is not interrupted and nothing replays its entrance); it counts up and restarts its timer.
      const same = s.toasts.find(t => t.title === toast.title && t.detail === toast.detail && t.tone === toast.tone && scope(t) === scope(toast))
      if (same) {
        id = same.id
        return { toasts: s.toasts.map(t => (t.id === same.id ? { ...t, ...toast, action: toast.action, id: t.id, count: (t.count ?? 1) + 1 } : t)) }
      }
      id = nextId++
      const toasts = [...s.toasts]
      if (toasts.length >= MAX_SHOWN) {
        // Room is made from what matters least: a plain notice first, then a warning. Errors are only pushed out once even a stack of them is long.
        const calm = toasts.findIndex(t => !loud(t))
        const warn = toasts.findIndex(t => t.tone === 'warn')
        if (calm >= 0) toasts.splice(calm, 1)
        else if (!loud(toast)) {
          id = 0
          return s
        }
        else if (warn >= 0) toasts.splice(warn, 1)
        else if (toasts.length >= MAX_ERRORS) toasts.shift()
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

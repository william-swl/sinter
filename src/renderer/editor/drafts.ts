import { create } from 'zustand'
import type { Note, Change } from '../../shared/desktop'
import i18n from '../i18n'
import { toast } from '../store/toasts'
export async function commit(root: string, value: Change) {
  const result = await window.sinter.change(root, value).catch(() => 'fail')
  if (result !== 'ok') toast({ tone: 'warn', title: i18n.t('desk.' + result) })
  return result === 'ok'
}
export const useDrafts = create<{ notes: Record<string, Note>; confirm?: { done: (accept: boolean) => void; ids: string[] } }>(() => ({ notes: {} }))
export function discard(ids: string[]) {
  useDrafts.setState((s) => ({ notes: Object.fromEntries(Object.entries(s.notes).filter(([id]) => !ids.includes(id))) }))
}
export async function guard(ids = Object.keys(useDrafts.getState().notes)) {
  const dirty = ids.filter((id) => useDrafts.getState().notes[id])
  if (!dirty.length) return true
  if (useDrafts.getState().confirm) return false
  return new Promise<boolean>((resolve) =>
    useDrafts.setState({
      confirm: {
        ids: dirty,
        done: (ok) => {
          if (ok) discard(dirty)
          useDrafts.setState({ confirm: undefined })
          resolve(ok)
        }
      }
    })
  )
}

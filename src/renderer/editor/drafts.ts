import { create } from 'zustand'
import type { Note, Change } from '../../shared/desktop'
import i18n from '../i18n'
import { toast } from '../store/toasts'

/** R-DESK-07: an unsaved edit of a claim, as far as the guard is concerned. `hash` is the version it started from. */
export interface ClaimEdit {
  id: string
  hash: string
  title: string
  body: string
  related_concepts: string[]
  related_raw: string[]
}

export async function commit(root: string, value: Change) {
  const result = await window.sinter.change(root, value).catch(() => 'fail')
  if (result !== 'ok') toast({ tone: 'warn', title: i18n.t('desk.' + result) })
  return result === 'ok'
}

interface Drafts {
  notes: Record<string, Note>
  claims: Record<string, ClaimEdit>
  confirm?: { done: (accept: boolean) => void; ids: string[] }
  /** The draft whose editor should open in edit mode with the cursor in its title (set by the save prompt's "go to draft"). */
  focus?: string
}
export const useDrafts = create<Drafts>(() => ({ notes: {}, claims: {} }))

/** Every tab (concept or claim) that has unsaved text. */
export const draftIds = (s: Pick<Drafts, 'notes' | 'claims'> = useDrafts.getState()): string[] => [...Object.keys(s.notes), ...Object.keys(s.claims)]
export const hasDrafts = (): boolean => draftIds().length > 0
export const draftTitle = (id: string): string => {
  const s = useDrafts.getState()
  return (s.notes[id]?.title ?? s.claims[id]?.title)?.trim() || i18n.t('untitledDraft', { id })
}

export function discard(ids: string[]) {
  const drop = <T,>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).filter(([id]) => !ids.includes(id)))
  useDrafts.setState((s) => ({ notes: drop(s.notes), claims: drop(s.claims) }))
}

export async function guard(ids = draftIds()) {
  const state = useDrafts.getState()
  const dirty = ids.filter((id) => state.notes[id] || state.claims[id])
  if (!dirty.length) return true
  if (state.confirm) return false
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

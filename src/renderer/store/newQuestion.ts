import { create } from 'zustand'

/** Whether the queue's "new question" form is open; the empty-session screen opens it too (R-Q-09). */
export const useNewQuestion = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open })
}))

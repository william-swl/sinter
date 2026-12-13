import { create } from 'zustand'
import type { ClaimDraftRequest } from '../../shared/claims'

/** R-CLM-05: the claim draft dialog is open for this request, or closed (null). */
export const useClaimDraft = create<{ request: ClaimDraftRequest | null; open(request: ClaimDraftRequest): void; close(): void }>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null })
}))

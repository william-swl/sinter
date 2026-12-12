import type { SinterApi } from '../shared/ipc'

declare global {
  interface Window {
    sinter: SinterApi
  }
}

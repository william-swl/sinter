import { z } from 'zod'
export const Bounds = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
export const BrowserAction = z.object({
  id: z.string().regex(/^web_[a-z0-9-]+$/i),
  root: z.string(),
  op: z.enum(['mount', 'bounds', 'close', 'go', 'back', 'forward', 'reload', 'auto', 'ingest', 'read', 'select', 'external', 'stop']),
  url: z.string().max(8192).optional(),
  rect: Bounds.optional(),
  enabled: z.boolean().optional(),
  zh: z.boolean().optional()
})
export type Action = z.infer<typeof BrowserAction>
export interface BrowserUpdate {
  id: string
  url?: string
  title?: string
  state?: 'loading' | 'ready' | 'failed' | 'blocked'
  /** With `failed`: the address that did not load (the page URL still names the one before it). */
  failedUrl?: string
  notice?: 'blocked' | 'empty' | 'queued' | 'queueFailed' | 'download' | 'downloadFailed' | 'unreadable' | 'privateAddress' | 'emptyPage' | 'documentTooLarge'
  open?: string
  /** With `download`: the notice answers the person's own "ingest this page", not a download the browser saved in the background. */
  manual?: boolean
  /** The `raw/` file a `download` notice saved. */
  file?: string
  shortcut?: string
  auto?: boolean
  /** R-BRW-04: whether the page has an earlier / later entry to go to. */
  canGoBack?: boolean
  canGoForward?: boolean
}
export function webUrl(input: string) {
  try {
    const url = new URL(input)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}
export function bounds(r: z.infer<typeof Bounds>, width: number, height: number, zoom: number) {
  const x = Math.max(0, Math.round(r.x * zoom)),
    y = Math.max(0, Math.round(r.y * zoom))
  return {
    x,
    y,
    width: Math.max(0, Math.min(width - x, Math.round(r.width * zoom))),
    height: Math.max(0, Math.min(height - y, Math.round(r.height * zoom)))
  }
}

import { readFileSync, writeFileSync } from 'node:fs'
import type { BrowserWindow, Rectangle } from 'electron'
import { z } from 'zod'

const state = z.object({
  x: z.int32(), y: z.int32(), width: z.int32().min(720), height: z.int32().min(480), maximized: z.boolean()
})

export function restoreWindow(input: unknown, workArea: (bounds: Rectangle) => Rectangle) {
  const parsed = state.safeParse(input)
  if (!parsed.success) return null
  const b = parsed.data
  const a = workArea(b)
  const overlap = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x)
  return overlap >= 80 && b.y >= a.y - 8 && b.y + 40 <= a.y + a.height ? b : null
}

export function readWindow(file: string, workArea: (bounds: Rectangle) => Rectangle) {
  try {
    return restoreWindow(JSON.parse(readFileSync(file, 'utf8')), workArea)
  } catch {
    return null
  }
}

export function trackWindow(win: BrowserWindow, file: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    clearTimeout(timer)
    timer = undefined
    if (win.isDestroyed()) return
    try {
      writeFileSync(file, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }))
    } catch {
      // A read-only profile must not prevent closing the window.
    }
  }
  const save = () => {
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) {
      clearTimeout(timer)
      timer = undefined
      return
    }
    write()
  }
  const schedule = () => { timer ??= setTimeout(save, 300) }
  win.on('resize', schedule)
  win.on('move', schedule)
  win.on('maximize', schedule)
  win.on('unmaximize', schedule)
  // Entering full screen or minimizing: keep the normal bounds from just before, as the window is about to stop reporting them.
  win.on('enter-full-screen', write)
  win.on('minimize', write)
  win.on('close', save)
  win.on('closed', () => clearTimeout(timer))
}

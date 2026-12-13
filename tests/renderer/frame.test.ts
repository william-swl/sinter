import { describe, expect, it } from 'vitest'
import { perFrame } from '../../src/renderer/browser/frame'

describe('browser view sync', () => {
  it('[R-BRW-01] many DOM changes in one frame measure the native view once', () => {
    const queue = new Map<number, () => void>()
    let next = 1
    const raf = (cb: () => void) => (queue.set(next, cb), next++)
    let runs = 0
    const frame = perFrame(() => runs++, raf, (id) => queue.delete(id))
    for (let i = 0; i < 50; i++) frame.run()
    expect(queue.size).toBe(1)
    queue.forEach((cb) => cb())
    queue.clear()
    expect(runs).toBe(1)
    frame.run()
    frame.cancel()
    expect(queue.size).toBe(0)
    expect(runs).toBe(1)
  })
})

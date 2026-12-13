/** Runs `fn` at most once per animation frame, however many times `run` is called before it. */
export function perFrame(fn: () => void, raf: (cb: () => void) => number = requestAnimationFrame, cancelRaf: (id: number) => void = cancelAnimationFrame) {
  let frame = 0
  return {
    run() {
      if (frame) return
      frame = raf(() => {
        frame = 0
        fn()
      })
    },
    cancel() {
      if (frame) cancelRaf(frame)
      frame = 0
    }
  }
}

import { useEffect, useRef } from 'react'

/**
 * R-DESK-26: a quiet pause saves what was typed. Every change to `token` starts the wait over; `enabled` is false while a save could only fail
 * (a conflict, a vanished file, an empty title) or is already running.
 */
export function Autosave({ token, enabled, run, delay = 1500 }: { token: unknown; enabled: boolean; run: () => void; delay?: number }) {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => latest.current(), delay)
    return () => clearTimeout(timer)
  }, [token, enabled, delay])
  return null
}

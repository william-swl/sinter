import { useCallback, useEffect, useMemo, useRef } from 'react'

/**
 * One pending timeout per use: setting it again replaces the earlier one, and it is cleared when the component goes away,
 * so a "copied" label never flips a component that is no longer there, or ends sooner than its latest trigger asked.
 */
export function useTimer() {
  const id = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = useCallback(() => {
    if (id.current !== null) clearTimeout(id.current)
    id.current = null
  }, [])
  const set = useCallback(
    (fn: () => void, ms: number) => {
      clear()
      id.current = setTimeout(() => {
        id.current = null
        fn()
      }, ms)
    },
    [clear]
  )
  useEffect(() => clear, [clear])
  return useMemo(() => ({ set, clear }), [set, clear])
}

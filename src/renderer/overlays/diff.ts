import { diffLines } from 'diff'

export type DiffRow = { kind: 'same' | 'added' | 'removed'; text: string } | { kind: 'skip'; count: number }

export interface FileDiff {
  rows: DiffRow[]
  added: number
  removed: number
}

const lines = (value: string): string[] => {
  const out = value.split('\n')
  if (out.at(-1) === '') out.pop()
  return out
}

/**
 * R-SNAP-06: a line diff reduced to what changed. Unchanged stretches keep `context` lines next to each change and
 * the rest is folded into one `skip` row; `context: Infinity` keeps everything.
 */
export function fileDiff(before: string, after: string, context = 3): FileDiff {
  const rows: DiffRow[] = []
  let added = 0
  let removed = 0
  const parts = diffLines(before, after)
  parts.forEach((part, i) => {
    const ls = lines(part.value)
    if (part.added || part.removed) {
      if (part.added) added += ls.length
      else removed += ls.length
      for (const text of ls) rows.push({ kind: part.added ? 'added' : 'removed', text })
      return
    }
    const first = i === 0
    const last = i === parts.length - 1
    // The file's first and last stretches have a change on one side only; with unlimited context nothing is folded at all.
    const head = first && Number.isFinite(context) ? 0 : context
    const tail = last && Number.isFinite(context) ? 0 : context
    if (ls.length <= head + tail + 1) return void ls.forEach((text) => rows.push({ kind: 'same', text }))
    ls.slice(0, head).forEach((text) => rows.push({ kind: 'same', text }))
    rows.push({ kind: 'skip', count: ls.length - head - tail })
    ls.slice(ls.length - tail).forEach((text) => rows.push({ kind: 'same', text }))
  })
  return { rows, added, removed }
}

/** R-SNAP-06: "just now", "12 min ago · 14:05", "Today 14:05", "Yesterday 14:05" or "12-11 14:05" in the reader's local time. */
export function whenParts(iso: string, now: Date): { kind: 'now' | 'minutes' | 'today' | 'yesterday' | 'date'; minutes?: number; time: string; date?: string } | null {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const two = (n: number) => String(n).padStart(2, '0')
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60000)
  if (minutes < 1) return { kind: 'now', time }
  if (minutes < 60) return { kind: 'minutes', minutes, time }
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(at)) / 86400000)
  if (days === 0) return { kind: 'today', time }
  if (days === 1) return { kind: 'yesterday', time }
  return { kind: 'date', time, date: `${two(at.getMonth() + 1)}-${two(at.getDate())}` }
}

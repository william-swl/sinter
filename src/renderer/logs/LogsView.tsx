import { useState, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { LogEvent } from '../../shared/schema'
import { toast } from '../store/toasts'

/** R-DESK-12: `key=value key=value …` of a payload on one line, cut to `max` characters. */
export function summarize(payload: Record<string, unknown>, max = 90): string {
  const text = Object.entries(payload)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ')
    .replace(/\s+/g, ' ')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** R-DESK-12: the event time in the reader's own clock. */
export const localTime = (iso: string): string => {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`
}

function LogRow({ event, onTrace }: { event: LogEvent; onTrace: (id: string) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const json = JSON.stringify(event.payload, null, 2)
  return (
    <div className="rounded border border-line p-2 break-all" data-testid="log-row">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <small title={event.ts}>{localTime(event.ts)}</small>
        <b>{event.event}</b>
        <button className="text-accent-soft" onClick={() => onTrace(event.trace_id)}>
          {event.trace_id}
        </button>
      </div>
      <button type="button" className="mt-0.5 block w-full text-left text-fg-2 hover:text-fg" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="mr-1">{open ? '▾' : '▸'}</span>
        {summarize(event.payload) || t('desk.noPayload')}
      </button>
      {open && (
        <div className="mt-1">
          <pre className="whitespace-pre-wrap" data-testid="log-json">
            {json}
          </pre>
          <button
            className="l-btn l-btn-sm"
            onClick={() => {
              void navigator.clipboard.writeText(json).then(
                () => {
                  setCopied(true)
                  clearTimeout(copiedTimer.current)
                  copiedTimer.current = setTimeout(() => setCopied(false), 1500)
                },
                () => toast({ tone: 'warn', title: t('chat.copyFailed') })
              )
            }}
          >
            {copied ? t('chat.copied') : t('desk.copy')}
          </button>
        </div>
      )}
    </div>
  )
}

export function LogsView() {
  const [events, set] = useState<LogEvent[]>([])
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading')
  const [filter, type] = useState('')
  const [trace, choose] = useState('')
  const [query, setQuery] = useState('')
  const { t } = useTranslation()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true,
      seq = 0
    function refresh() {
      const request = ++seq
      void window.sinter.logs().then(
        (rows) => {
          if (!active || request !== seq) return
          set(rows.reverse())
          setStatus('ready')
        },
        () => active && request === seq && setStatus('error')
      )
    }
    refresh()
    const timer = setInterval(refresh, 30000)
    // Events come in bursts (an import writes dozens): one reload shortly after the last.
    let soon: ReturnType<typeof setTimeout> | undefined
    const off = window.sinter.on('trace:changed', () => {
      clearTimeout(soon)
      soon = setTimeout(refresh, 400)
    })
    return () => {
      active = false
      off()
      clearInterval(timer)
      clearTimeout(soon)
    }
  }, [attempt])
  // The text each event is searched in and its row key, made once per load, not on every keystroke.
  const { keys, text } = useMemo(() => {
    const keys = new Map<LogEvent, string>()
    const text = new Map<LogEvent, string>()
    // Identical events are told apart by counting from the oldest, which new arrivals never change.
    const seen = new Map<string, number>()
    for (const e of [...events].reverse()) {
      const payload = JSON.stringify(e.payload)
      const base = `${e.ts}|${e.trace_id}|${e.event}|${payload}`
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      keys.set(e, `${base}#${n}`)
      text.set(e, `${e.event} ${e.trace_id} ${payload}`.toLowerCase())
    }
    return { keys, text }
  }, [events])
  const q = query.trim().toLowerCase()
  const shown = events.filter((e) => (!trace || e.trace_id === trace) && (!filter || e.event === filter) && (!q || text.get(e)?.includes(q)))
  return (
    <div className="p-2 text-meta space-y-2 select-text">
      <div className="flex flex-wrap items-center gap-2">
        <input className="l-input !mt-0 flex-1 min-w-24" aria-label={t('desk.searchLogs')} placeholder={t('desk.searchLogs')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="l-select !mt-0 !w-auto" aria-label={t('desk.eventType')} value={filter} onChange={(e) => type(e.target.value)}>
          <option value="">{t('desk.all')}</option>
          {Array.from(new Set(events.map((e) => e.event))).map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
      </div>
      {trace && (
        <button className="l-btn" onClick={() => choose('')}>
          {trace} ×
        </button>
      )}
      {status === 'loading' && <p className="text-fg-3">{t('desk.loading')}</p>}
      {status === 'error' && (
        <p className="text-danger" role="alert">
          {t('desk.logsFailed')}{' '}
          <button type="button" className="underline" onClick={() => (setStatus('loading'), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </p>
      )}
      {status === 'ready' && shown.length === 0 && <p className="text-fg-3">{t('desk.noLogs')}</p>}
      {shown.map((e, i) => (
        <LogRow
          key={keys.get(e) ?? i}
          event={e}
          onTrace={(id) => {
            choose(id)
            type('')
            setQuery('')
          }}
        />
      ))}
    </div>
  )
}

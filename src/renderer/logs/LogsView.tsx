import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { LogEvent } from '../../shared/schema'
export function LogsView() {
  const [events, set] = useState<LogEvent[]>([])
  const [filter, type] = useState('')
  const [trace, choose] = useState('')
  const { t } = useTranslation()
  useEffect(() => {
    let active = true,
      seq = 0
    function refresh() {
      const request = ++seq
      void window.sinter.logs().then((rows) => {
        if (active && request === seq) set(rows.reverse())
      })
    }
    refresh()
    const timer = setInterval(refresh, 30000)
    const off = window.sinter.on('trace:changed', refresh)
    return () => {
      active = false
      off()
      clearInterval(timer)
    }
  }, [])
  return (
    <div className="p-2 text-meta space-y-2 select-text">
      <select className="l-select !mt-0 !w-auto" value={filter} onChange={(e) => type(e.target.value)}>
        <option value="">{t('desk.all')}</option>
        {Array.from(new Set(events.map((e) => e.event))).map((e) => (
          <option key={e}>{e}</option>
        ))}
      </select>
      {trace && (
        <button className="l-btn" onClick={() => choose('')}>
          {trace} ×
        </button>
      )}
      {events
        .filter((e) => (!trace || e.trace_id === trace) && (!filter || e.event === filter))
        .map((e, i) => (
          <div className="rounded border border-line p-2 break-all" key={i}>
            <small>{e.ts.slice(11, 23)} UTC</small> <b>{e.event}</b>
            <button
              className="text-accent-soft"
              onClick={() => {
                choose(e.trace_id)
                type('')
              }}
            >
              {e.trace_id}
            </button>
            <pre className="whitespace-pre-wrap">{JSON.stringify(e.payload, null, 2)}</pre>
          </div>
        ))}
    </div>
  )
}

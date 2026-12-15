import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LogEvent } from '../../shared/schema'
import { useWorkspace } from '../store/workspace'
import { CacheStatus } from '../shell/CacheStatus'
import { LogsView, localTime } from './LogsView'

const base = (path: unknown) => String(path ?? '').split('/').pop() ?? ''
const count = (v: unknown) => (Array.isArray(v) ? v.length : Number(v ?? 0))

/** The sentence a learner reads for an event; null for the events that only matter to a developer. */
export function describe(t: TFunction, e: LogEvent): string | null {
  const p = e.payload
  switch (e.event) {
    case 'ingest.done':
      return t('right.actIngest', { file: base(p.file), sections: p.sections ?? 0 })
    case 'ingest.degraded':
      return t('right.actDegraded', { file: base(p.file) })
    case 'ingest.cancelled':
      return t('right.actCancelled', { file: base(p.file) })
    case 'kickoff.done':
      return t('right.actKickoff', { file: base(p.source), concepts: count(p.created), questions: p.questions ?? 0 })
    case 'compiler.commit':
      return t('right.actCompiled')
    case 'compiler.dropped':
      return t('right.actDropped')
    case 'session.finalized':
      return t('right.actFinalized')
    case 'circuit.tripped':
      return t('right.actTripped')
    case 'circuit.resumed':
      return t('right.actResumed')
    case 'error.caught':
      return t('right.actError', { where: String(p.where ?? '') })
    default:
      return null
  }
}

/** The third right-hand tab: what Sinter did for the learner, in plain sentences. The raw event log and cache numbers sit one click away. */
export function ActivityView() {
  const { t } = useTranslation()
  const [events, setEvents] = useState<LogEvent[]>([])
  const [tech, setTech] = useState(false)
  const traceId = useWorkspace((s) => s.traceId)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let active = true
    const load = () =>
      void window.sinter.logs().then(
        (rows) => active && setEvents([...rows].reverse()),
        () => {}
      )
    load()
    const off = window.sinter.on('trace:changed', load)
    return () => {
      active = false
      off()
    }
  }, [])
  const rows = events.flatMap((e) => {
    const text = describe(t, e)
    return text ? [{ e, text }] : []
  })
  return (
    <div className="p-2 text-meta space-y-2 select-text">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="l-btn l-btn-subtle l-btn-sm" aria-pressed={tech} onClick={() => setTech((v) => !v)}>
          {tech ? t('right.hideTech') : t('right.showTech')}
        </button>
        {tech && traceId && (
          <button
            type="button"
            className="font-mono-num text-xs text-fg-3 hover:text-fg"
            title={t('status.copyTrace')}
            data-testid="trace-id"
            onClick={() => void navigator.clipboard.writeText(traceId).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
          >
            {copied ? t('chat.copied') : traceId}
          </button>
        )}
      </div>
      {tech ? (
        <>
          <CacheStatus />
          <LogsView />
        </>
      ) : rows.length === 0 ? (
        <p className="text-fg-3">{t('right.actEmpty')}</p>
      ) : (
        <ul className="m-0 p-0 list-none space-y-1" data-testid="activity-list">
          {rows.map(({ e, text }, i) => (
            <li key={`${e.ts}|${e.event}|${i}`} className={`flex gap-2 py-1 ${e.event === 'error.caught' || e.event === 'circuit.tripped' ? 'text-danger' : 'text-fg-2'}`}>
              <small className="shrink-0 text-fg-3" title={e.ts}>
                {localTime(e.ts)}
              </small>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

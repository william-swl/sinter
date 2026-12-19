import { useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LogEvent } from '../../shared/schema'
import { useWorkspace } from '../store/workspace'
import { CacheStatus } from '../shell/CacheStatus'
import { LogsView, localTime } from './LogsView'
import { openRawFile } from '../source/open'
import { toast } from '../store/toasts'
import { useLearning } from '../store/learning'
import { FilterPill } from '../ui/Switch'
import { baseName } from '../ui/path'

const base = (path: unknown) => baseName(String(path ?? ''))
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
      return t('right.actError', { where: t(`right.actWhere_${String(p.where ?? '').split('.')[0]}`, { defaultValue: String(p.where ?? '') }) })
    default:
      return null
  }
}

/** The third right-hand tab: what Sinter did for the learner, in plain sentences. The raw event log and cache numbers sit one click away. */
export function ActivityView() {
  const { t } = useTranslation()
  const [events, setEvents] = useState<LogEvent[]>([])
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [only, setOnly] = useState<'all' | 'sources' | 'problems'>('all')
  const [tech, setTech] = useState(false)
  const root = useWorkspace(s => s.view?.root)
  const traceId = useWorkspace((s) => s.traceId)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const copyTrace = (id: string) =>
    navigator.clipboard.writeText(id).then(
      () => {
        setCopied(true)
        clearTimeout(copiedTimer.current)
        copiedTimer.current = setTimeout(() => setCopied(false), 1500)
      },
      () => toast({ tone: 'warn', title: t('chat.copyFailed') })
    )
  useEffect(() => {
    // The technical log has its own list and its own subscription; this one rests while it is shown.
    if (tech) return
    let active = true
    // A burst of events (an import writes dozens) is one reload shortly after the last of them.
    let timer: ReturnType<typeof setTimeout> | undefined
    // Only the answer to the latest request is shown; a slow earlier one cannot cover a newer list.
    let seq = 0
    const load = () => {
      const mine = ++seq
      void window.sinter.logs().then(
        (rows) => active && mine === seq && (setEvents([...rows].reverse()), setState('ready')),
        () => active && mine === seq && setState('error')
      )
    }
    load()
    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(load, 400)
    }
    const off = window.sinter.on('trace:changed', soon)
    return () => {
      active = false
      clearTimeout(timer)
      off()
    }
  }, [attempt, root, tech])
  const problem = (e: LogEvent) => e.event === 'error.caught' || e.event === 'circuit.tripped' || e.event === 'ingest.degraded'
  // A row's key is the event itself (time, name, text), told apart from an identical one only by how many came before it — so it survives new events arriving at the top.
  const seen = new Map<string, number>()
  const rows = [...events].reverse().flatMap((e) => {
    const text = describe(t, e)
    if (!text) return []
    const base = `${e.ts}|${e.event}|${text}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    if (only === 'problems' && !problem(e)) return []
    if (only === 'sources' && !/^(ingest|kickoff)\./.test(e.event)) return []
    return [{ e, text, key: `${base}#${n}` }]
  }).reverse()
  // The raw file an event is about, when it has one — a click opens it.
  const fileOf = (e: LogEvent): string | null => {
    const f = e.payload.file ?? e.payload.source
    return typeof f === 'string' && f.startsWith('raw/') ? f : null
  }
  const open = (file: string) => {
    const raw = useWorkspace.getState().view?.raw.find((r) => r.file === file)
    if (!raw) return void toast({ tone: 'warn', title: t('right.actGone') })
    void openRawFile(file, raw.name, { indexed: raw.indexed, busy: useLearning.getState().ingest.some((i) => i.file === file), t })
  }
  /** Today's events show the time; older ones show the day too. */
  const stamp = (iso: string) => {
    const d = new Date(iso)
    // A time that cannot be read is shown as it was written, not as "NaN".
    if (Number.isNaN(d.getTime())) return iso
    const same = d.toDateString() === new Date().toDateString()
    return same ? localTime(iso) : `${d.getMonth() + 1}/${d.getDate()} ${localTime(iso).slice(0, 5)}`
  }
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
            onClick={() => void copyTrace(traceId)}
          >
            {copied ? t('chat.copied') : traceId}
          </button>
        )}
      </div>
      {tech ? (
        <>
          <CacheStatus placement="bottom" />
          <LogsView />
        </>
      ) : state === 'loading' ? (
        <p className="text-fg-3" role="status">
          {t('desk.loading')}
        </p>
      ) : state === 'error' ? (
        <p className="text-danger" role="alert">
          {t('desk.logsFailed')}{' '}
          <button type="button" className="underline" onClick={() => (setState('loading'), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </p>
      ) : (
        <>
          <div className="flex gap-1.5" role="group" aria-label={t('right.actFilter')}>
            {(['all', 'sources', 'problems'] as const).map((k) => (
              <FilterPill key={k} pressed={only === k} onClick={() => setOnly(k)}>
                {t(`right.actFilter_${k}`)}
              </FilterPill>
            ))}
          </div>
          {rows.length === 0 ? (
            only === 'all' ? (
              <p className="text-fg-3">{t('right.actEmpty')}</p>
            ) : (
              <p className="text-fg-3" data-testid="activity-nomatch">
                {t('right.actNoMatch')}{' '}
                <button type="button" className="underline" onClick={() => setOnly('all')}>
                  {t('right.actShowAll')}
                </button>
              </p>
            )
          ) : (
            <ul className="m-0 p-0 list-none space-y-1" data-testid="activity-list">
              {rows.map(({ e, text, key }) => {
                const file = fileOf(e)
                return (
                  <li key={key} className={`flex gap-2 py-1 ${problem(e) ? 'text-danger' : 'text-fg-2'}`}>
                    <small className="shrink-0 text-fg-3" title={e.ts}>
                      {stamp(e.ts)}
                    </small>
                    {file ? (
                      <button type="button" className="text-left hover:text-fg underline decoration-dotted underline-offset-2" onClick={() => open(file)}>
                        {text}
                      </button>
                    ) : (
                      <span>{text}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

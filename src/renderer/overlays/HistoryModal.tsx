import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TimelineEntry } from '../../shared/schema'
import { guard } from '../editor/drafts'
import { fileDiff, whenParts } from './diff'
/** One changed file: its name, how much changed, and by default only the changed lines with a little context. */
function FileChange({ file, before, after }: { file: string; before: string; after: string }) {
  const { t } = useTranslation()
  const [full, setFull] = useState(false)
  const diff = fileDiff(before, after, full ? Infinity : 3)
  // A big change starts folded: the summary line (file and how many lines) is enough to scan the list.
  const big = diff.added + diff.removed > 60
  return (
    <details open={!big} data-testid="history-file">
      <summary>
        {file} <span className="font-mono-num text-meta text-mastered">+{diff.added}</span> <span className="font-mono-num text-meta text-danger">−{diff.removed}</span>
      </summary>
      <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" aria-pressed={full} onClick={() => setFull((f) => !f)}>
        {t(full ? 'desk.changedOnly' : 'desk.fullDiff')}
      </button>
      <pre className="max-h-44 overflow-auto whitespace-pre-wrap select-text text-meta">
        {diff.rows.map((r, i) =>
          r.kind === 'skip' ? (
            <span key={i} className="text-fg-3" data-testid="diff-skip">
              {t('desk.unchangedLines', { count: r.count })}
              {'\n'}
            </span>
          ) : (
            <span key={i} className={r.kind === 'added' ? 'text-mastered' : r.kind === 'removed' ? 'text-danger' : ''}>
              {r.kind === 'added' ? '+ ' : r.kind === 'removed' ? '− ' : '  '}
              {r.text}
              {'\n'}
            </span>
          )
        )}
      </pre>
    </details>
  )
}

export function HistoryModal({ close }: { close: () => void }) {
  const { t } = useTranslation()
  // R-SNAP-06: when a snapshot was taken, in the reader's own time.
  const when = (iso: string): string => {
    const w = whenParts(iso, new Date())
    if (!w) return iso
    if (w.kind === 'now') return t('history.justNow')
    if (w.kind === 'minutes') return t('history.minutesAgo', { count: w.minutes, time: w.time })
    if (w.kind === 'today') return t('history.today', { time: w.time })
    if (w.kind === 'yesterday') return t('history.yesterday', { time: w.time })
    return `${w.date} ${w.time}`
  }
  const [entries, set] = useState<TimelineEntry[]>([])
  const [id, select] = useState('')
  const [files, show] = useState<Awaited<ReturnType<typeof window.sinter.preview>>>([])
  const [confirm, ask] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    void window.sinter.history.list().then(set)
  }, [])
  useEffect(() => {
    let live = true
    if (id)
      void window.sinter.preview(id).then(
        (data) => {
          if (live) show(data)
        },
        () => {
          if (live) fail(true)
        }
      )
    return () => {
      live = false
    }
  }, [id])
  return (
    <>
      {!entries.length && t('desk.empty')}
      <div className="max-h-40 overflow-auto">
        {entries.map((e) => (
          <button
            className="block w-full text-left py-2 aria-pressed:text-accent-soft"
            key={e.snapshot_id}
            aria-pressed={id === e.snapshot_id}
            onClick={() => {
              select(e.snapshot_id)
              ask(false)
              show([])
              fail(false)
            }}
          >
            <span title={new Date(e.ts).toLocaleString()}>{when(e.ts)}</span> · {e.actor} · {e.reason}
          </button>
        ))}
      </div>
      {files.map((f) => (
        <FileChange key={f.file} file={f.file} before={f.before} after={f.after} />
      ))}
      {error && <p role="alert">{t('desk.fail')}</p>}
      {confirm && <p>{t('desk.undo')}</p>}
      {!!files.length && (
        <div className="flex items-center gap-2">
          <button
            className="l-btn px-3 bg-accent text-on-accent"
            onClick={async () => {
              if (!confirm) return ask(true)
              if (await guard())
                try {
                  await window.sinter.history.restore(id)
                  close()
                } catch {
                  fail(true)
                }
            }}
          >
            {t(confirm ? 'desk.confirm' : 'desk.restore')}
          </button>
          {confirm && (
            <button className="l-btn l-btn-subtle px-3" onClick={() => ask(false)}>
              {t('desk.cancel')}
            </button>
          )}
        </div>
      )}
    </>
  )
}

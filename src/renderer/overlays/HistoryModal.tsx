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
  // R-SNAP-06: "nothing yet" is only said once the list has really arrived; a preview and a restore each show that they are under way.
  const [entries, set] = useState<TimelineEntry[] | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [id, select] = useState('')
  const [loaded, show] = useState<{ id: string; files: Awaited<ReturnType<typeof window.sinter.preview>> }>({ id: '', files: [] })
  const files = loaded.id === id ? loaded.files : []
  const [confirm, ask] = useState(false)
  const [error, fail] = useState(false)
  const [listFailed, setListFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    void window.sinter.history.list().then(
      (list) => live && (set(list), setListFailed(false)),
      () => live && setListFailed(true)
    )
    return () => {
      live = false
    }
  }, [attempt])
  useEffect(() => {
    let live = true
    if (id)
      void window.sinter.preview(id).then(
        (data) => {
          if (live) show({ id, files: data })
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
      {listFailed ? (
        <div role="alert" className="flex items-center gap-2">
          <span className="text-danger">{t('desk.historyFailed')}</span>
          <button type="button" className="l-btn l-btn-sm" onClick={() => (setListFailed(false), set(null), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </div>
      ) : entries === null ? (
        <p role="status">{t('desk.loading')}</p>
      ) : (
        !entries.length && t('desk.empty')
      )}
      <div className="max-h-40 overflow-auto">
        {(entries ?? []).map((e) => (
          <button
            className="block w-full text-left py-2 aria-pressed:text-accent-soft"
            key={e.snapshot_id}
            aria-pressed={id === e.snapshot_id}
            onClick={() => {
              select(e.snapshot_id)
              ask(false)
              fail(false)
            }}
          >
            <span title={new Date(e.ts).toLocaleString()}>{when(e.ts)}</span> · {e.actor} · {e.reason}
          </button>
        ))}
      </div>
      {id && loaded.id !== id && !error && <p role="status" data-testid="history-loading">{t('desk.loading')}</p>}
      {id && loaded.id === id && !files.length && <p className="text-fg-3" data-testid="history-no-diff">{t('desk.noDiff')}</p>}
      <div className="max-h-[40vh] overflow-y-auto">
        {files.map((f) => (
          <FileChange key={f.file} file={f.file} before={f.before} after={f.after} />
        ))}
      </div>
      {error && <p role="alert">{t('desk.fail')}</p>}
      {confirm && <p>{t('desk.undo')}</p>}
      {!!files.length && (
        <div className="flex items-center gap-2">
          <button
            className="l-btn l-btn-primary px-3"
            disabled={restoring}
            aria-busy={restoring}
            onClick={async () => {
              if (restoring) return
              if (!confirm) return ask(true)
              if (!(await guard())) return
              setRestoring(true)
              try {
                await window.sinter.history.restore(id)
                close()
              } catch {
                fail(true)
                setRestoring(false)
              }
            }}
          >
            {restoring ? t('desk.restoring') : t(confirm ? 'desk.confirm' : 'desk.restore')}
          </button>
          {confirm && (
            <button className="l-btn l-btn-subtle px-3" disabled={restoring} onClick={() => ask(false)}>
              {t('desk.cancel')}
            </button>
          )}
        </div>
      )}
    </>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isRestorable, type TimelineEntry } from '../../shared/schema'
import { guard } from '../editor/drafts'
import { diffWords } from 'diff'
import { fileDiff, whenParts, type DiffRow } from './diff'

/** What a snapshot's recorded reason means to a reader; an unknown one is shown as written. */
const REASONS: [RegExp, string][] = [
  [/^edit$/, 'edit'],
  [/^add$/, 'add'],
  [/^remove$/, 'remove'],
  [/^graph$/, 'graph'],
  [/^compile /, 'compile'],
  [/^(start|rename|delete|rebind) session|^sources of|^session$/, 'session'],
  [/^kickoff /, 'kickoff'],
  [/^import |^browser ingest|^update raw cache|^render pages|^delete raw\/|^reingest/, 'source'],
  [/^(rigor|evidence|impact|acknowledge|handle challenge|claim status)/, 'audit'],
  [/^(routing|project provider|remove project provider|use shared provider|source judgement)/, 'settings'],
  [/^rollback/, 'rollback'],
  [/^queue/, 'queue']
]
const reasonKey = (reason: string) => REASONS.find(([re]) => re.test(reason))?.[1]
type WordRow = DiffRow & { words?: { text: string; changed: boolean }[] }

/** A removed line right above an added one is a reworded line: its changed words are marked. */
function withWords(rows: DiffRow[]): WordRow[] {
  const out: WordRow[] = rows.map((r) => ({ ...r }))
  let i = 0
  while (i < out.length) {
    if (out[i]!.kind !== 'removed') {
      i++
      continue
    }
    // A block of removed lines followed by a block of added ones: line n of one is the reworded line n of the other.
    let r = i
    while (out[r]?.kind === 'removed') r++
    let a = r
    while (out[a]?.kind === 'added') a++
    for (let k = 0; k < Math.min(r - i, a - r); k++) {
      const gone = out[i + k]! as { text: string } & WordRow
      const came = out[r + k]! as { text: string } & WordRow
      const parts = diffWords(gone.text, came.text)
      gone.words = parts.filter((p) => !p.added).map((p) => ({ text: p.value, changed: !!p.removed }))
      came.words = parts.filter((p) => !p.removed).map((p) => ({ text: p.value, changed: !!p.added }))
    }
    i = Math.max(a, i + 1)
  }
  return out
}

/** One changed file: its name, how much changed, and by default only the changed lines with a little context. */
function FileChange({ file, before, after }: { file: string; before: string; after: string }) {
  const { t } = useTranslation()
  const [full, setFull] = useState(false)
  const diff = useMemo(() => fileDiff(before, after, full ? Infinity : 3), [before, after, full])
  // A big change starts folded: the summary line (file and how many lines) is enough to scan the list.
  const big = diff.added + diff.removed > 60
  // The changed words are worked out only for a file that is open; a folded big one costs nothing.
  const [opened, setOpened] = useState(!big)
  const rows = useMemo(() => (opened ? withWords(diff.rows) : (diff.rows as WordRow[])), [diff, opened])
  return (
    <details open={!big} onToggle={(e) => setOpened(e.currentTarget.open)} data-testid="history-file">
      <summary>
        {file} <span className="font-mono-num text-meta text-mastered">+{diff.added}</span> <span className="font-mono-num text-meta text-danger">−{diff.removed}</span>
      </summary>
      <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" aria-pressed={full} onClick={() => setFull((f) => !f)}>
        {t(full ? 'desk.changedOnly' : 'desk.fullDiff')}
      </button>
      <pre className="whitespace-pre-wrap select-text text-meta">
        {rows.map((r, i) =>
          r.kind === 'skip' ? (
            <span key={i} className="text-fg-3" data-testid="diff-skip">
              {t('desk.unchangedLines', { count: r.count })}
              {'\n'}
            </span>
          ) : (
            <span key={i} className={r.kind === 'added' ? 'text-mastered' : r.kind === 'removed' ? 'text-danger' : ''}>
              {r.kind === 'added' ? '+ ' : r.kind === 'removed' ? '− ' : '  '}
              {r.words ? r.words.map((w, j) => (w.changed ? <mark key={j} className={`rounded-sm px-0.5 ${r.kind === 'added' ? 'bg-mastered/20' : 'bg-danger/20'} text-inherit`}>{w.text}</mark> : <span key={j}>{w.text}</span>)) : r.text}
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
  // What the restore question was asked for, and whether the dialog is still there when an answer comes back.
  const idRef = useRef(id)
  const live = useRef(true)
  useEffect(() => {
    idRef.current = id
  }, [id])
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const [loaded, show] = useState<{ id: string; files: Awaited<ReturnType<typeof window.sinter.preview>> }>({ id: '', files: [] })
  const files = loaded.id === id ? loaded.files : []
  const [confirm, ask] = useState(false)
  const [previewAttempt, retryPreview] = useState(0)
  // A preview that could not be read and a restore that did not go through are different failures, each shown where it happened.
  const [previewError, failPreview] = useState(false)
  const [restoreError, failRestore] = useState(false)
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
  const selectedEntry = entries?.find((e) => e.snapshot_id === id)
  const readOnly = !!selectedEntry && !isRestorable(selectedEntry)
  useEffect(() => {
    let live = true
    // A snapshot of files that cannot be put back has no preview to fetch: it is shown as a record.
    if (id && !readOnly)
      void window.sinter.preview(id).then(
        (data) => {
          if (live) show({ id, files: data })
        },
        () => {
          if (live) failPreview(true)
        }
      )
    return () => {
      live = false
    }
  }, [id, previewAttempt, readOnly])
  const who = (actor: string) => t(actor === 'user' ? 'history.you' : 'history.system')
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)]" data-testid="history-layout">
      <div className="min-w-0">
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
        <ul className="max-h-[56vh] overflow-auto m-0 p-0 list-none" aria-label={t('history.timeline')}>
          {(entries ?? []).map((e) => {
            const key = reasonKey(e.reason)
            return (
              <li key={e.snapshot_id}>
              <button
                className="block w-full text-left px-2 py-1.5 rounded aria-pressed:bg-[var(--bg-selected)] hover:bg-hover"
                aria-pressed={id === e.snapshot_id}
                title={e.reason}
                onClick={() => {
                  // Choosing the one that failed to load again is a request to try again; the id has not changed, so nothing else would.
                  if (id === e.snapshot_id && previewError) retryPreview((n) => n + 1)
                  select(e.snapshot_id)
                  ask(false)
                  failPreview(false)
                  failRestore(false)
                }}
              >
                <span className="block text-ui text-fg">{key ? t(`history.kind_${key}`) : e.reason}</span>
                <span className="block text-meta text-fg-3" title={new Date(e.ts).toLocaleString()}>
                  {when(e.ts)} · {who(e.actor)}
                </span>
              </button>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="min-w-0 space-y-2">
        {!id && !!entries?.length && <p className="text-fg-3">{t('history.pick')}</p>}
        {id && readOnly && (
          <p className="text-fg-3" role="note" data-testid="history-readonly">
            {t('history.readOnly', { files: [...selectedEntry!.affected_files, ...selectedEntry!.absent].join(', ') })}
          </p>
        )}
        {id && !readOnly && loaded.id !== id && !previewError && <p role="status" data-testid="history-loading">{t('desk.loading')}</p>}
        {id && !readOnly && loaded.id === id && !files.length && <p className="text-fg-3" data-testid="history-no-diff">{t('desk.noDiff')}</p>}
        <div className="max-h-[48vh] overflow-y-auto">
          {files.map((f) => (
            <FileChange key={`${id}:${f.file}`} file={f.file} before={f.before} after={f.after} />
          ))}
        </div>
        {previewError && (
          <p role="alert" className="text-danger" data-testid="history-preview-error">
            {t('history.previewFailed')}{' '}
            <button className="l-btn l-btn-sm" onClick={() => { failPreview(false); retryPreview(n => n + 1) }}>{t('desk.retry')}</button>
          </p>
        )}
        {!!files.length && (
          <div className="flex flex-wrap items-center gap-2">
            {confirm ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 w-full p-2 rounded border-l-[3px] border-danger bg-danger/5" data-testid="history-confirm" onKeyDown={(e) => { if (e.key === 'Escape' && !restoring && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); ask(false); failRestore(false) } }}>
                <span className="flex-1 text-dense">{t('desk.undo')}</span>
                {restoreError && <span className="w-full text-dense text-danger" role="alert" data-testid="history-restore-error">{t('history.restoreFailed')}</span>}
                <button className="l-btn l-btn-subtle px-3" autoFocus disabled={restoring} onClick={() => (ask(false), failRestore(false))}>
                  {t('desk.cancel')}
                </button>
                <button
                  className="l-btn l-btn-danger px-3"
                  disabled={restoring}
                  aria-busy={restoring}
                  onClick={async () => {
                    if (restoring) return
                    const chosen = id
                    if (!(await guard())) return
                    // The person may have picked another entry, or closed the dialog, while the question was open.
                    if (!live.current || chosen !== idRef.current) return
                    setRestoring(true)
                    failRestore(false)
                    try {
                      await window.sinter.history.restore(chosen)
                      // Closed (or replaced by another dialog) while the restore ran: that one is not this answer's to close.
                      if (live.current) close()
                    } catch {
                      if (!live.current) return
                      failRestore(true)
                      setRestoring(false)
                    }
                  }}
                >
                  {restoring ? t('desk.restoring') : restoreError ? t('desk.retry') : t('desk.confirm')}
                </button>
              </div>
            ) : (
              <button className="l-btn l-btn-primary px-3" onClick={() => ask(true)}>
                {t('desk.restore')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

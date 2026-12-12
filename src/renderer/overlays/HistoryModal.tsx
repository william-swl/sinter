import { useState, useEffect } from 'react'
import { diffLines } from 'diff'
import { useTranslation } from 'react-i18next'
import type { TimelineEntry } from '../../shared/schema'
import { guard } from '../editor/drafts'
export function HistoryModal({ close }: { close: () => void }) {
  const { t } = useTranslation()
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
            {e.ts} · {e.actor} · {e.reason}
          </button>
        ))}
      </div>
      {files.map((f) => (
        <details open key={f.file}>
          <summary>{f.file}</summary>
          <pre className="max-h-44 overflow-auto whitespace-pre-wrap select-text text-meta">
            {diffLines(f.before, f.after).map((d, i) => (
              <span key={i} className={d.added ? 'text-mastered' : d.removed ? 'text-danger' : ''}>
                {d.added ? '+ ' : d.removed ? '− ' : '  '}
                {d.value}
              </span>
            ))}
          </pre>
        </details>
      ))}
      {error && <p role="alert">{t('desk.fail')}</p>}
      {confirm && <p>{t('desk.undo')}</p>}
      {!!files.length && (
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
      )}
    </>
  )
}

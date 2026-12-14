import { diffLines } from 'diff'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Citation } from '../../shared/workspace'

/** The `[^source#chunk]` anchors of a text, checked against the current cache, while `active`. */
export function useCitations(text: string, active: boolean): Citation[] {
  const [citations, setCitations] = useState<Citation[]>([])
  useEffect(() => {
    if (!active) return
    let live = true
    void window.sinter.source.citations(text).then(
      (c) => live && setCitations(c),
      () => live && setCitations([])
    )
    return () => {
      live = false
    }
  }, [active, text])
  return citations
}

/** R-DESK-06: choose the raw/ files something relates to; files that no longer exist stay listed so they can be removed. */
export function RelatedRaw({ value, files, onChange }: { value: string[]; files: string[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation()
  const toggle = (file: string) => onChange(value.includes(file) ? value.filter((f) => f !== file) : [...value, file])
  return (
    <div data-testid="related-raw">
      <span>{t('desk.related')}</span>
      <div className="flex flex-wrap gap-1 mt-1">
        {value.map((file) => (
          <span key={file} className="inline-flex items-center gap-1 px-2 rounded-full bg-[var(--bg-selected)] text-meta">
            <span className={files.includes(file) ? '' : 'line-through text-fg-3'}>{file}</span>
            {!files.includes(file) && (
              <span className="text-danger" title={t('desk.relatedMissing')} data-testid="source-deleted">
                ⚠ {t('desk.sourceDeleted')}
              </span>
            )}
            <button type="button" aria-label={`${t('desk.removeRelated')} ${file}`} onClick={() => toggle(file)}>
              ✕
            </button>
          </span>
        ))}
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer text-accent-soft">{t('desk.pickRelated')}</summary>
        <div className="mt-1 max-h-40 overflow-auto rounded-lg border border-line bg-surface p-1">
          {files.length === 0 && <p className="p-1 text-fg-3">{t('desk.noRaw')}</p>}
          {files.map((file) => (
            <label key={file} className="flex items-center gap-2 px-1.5 py-0.5 rounded hover:bg-hover">
              <input type="checkbox" className="l-check" checked={value.includes(file)} onChange={() => toggle(file)} />
              <span className="truncate">{file}</span>
            </label>
          ))}
        </div>
      </details>
    </div>
  )
}

/** R-DESK-07: choose related concepts by title, with a filter; ids that no longer exist stay listed (marked) so they can be removed. */
export function RelatedConcepts({ value, concepts, onChange }: { value: string[]; concepts: { id: string; title: string }[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState('')
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  const shown = concepts.filter((c) => c.title.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <div data-testid="related-concepts">
      <span>{t('claims.relatedConcepts')}</span>
      <div className="flex flex-wrap gap-1 mt-1">
        {value.map((id) => {
          const known = concepts.find((c) => c.id === id)
          return (
            <span key={id} className="inline-flex items-center gap-1 px-2 rounded-full bg-[var(--bg-selected)] text-meta">
              {known?.title ?? id}
              {!known && (
                <span className="text-danger" title={t('desk.relatedMissing')}>
                  ⚠
                </span>
              )}
              <button type="button" aria-label={`${t('desk.removeRelated')} ${known?.title ?? id}`} onClick={() => toggle(id)}>
                ✕
              </button>
            </span>
          )
        })}
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer text-accent-soft">{t('desk.pickConcepts')}</summary>
        <div className="mt-1 rounded-lg border border-line bg-surface p-1">
          <input className="l-input !mt-0 mb-1" aria-label={t('desk.filterConcepts')} placeholder={t('desk.filterConcepts')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="max-h-40 overflow-auto">
            {shown.map((c) => (
              <label key={c.id} className="flex items-center gap-2 px-1.5 py-0.5 rounded hover:bg-hover">
                <input type="checkbox" className="l-check" checked={value.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="truncate">{c.title}</span>
              </label>
            ))}
            {shown.length === 0 && <p className="p-1 text-fg-3">{t('desk.noConcepts')}</p>}
          </div>
        </div>
      </details>
    </div>
  )
}

/** R-DESK-06: what the file on disk says compared with the draft, line by line. */
export function Compare({ disk, mine }: { disk: string; mine: string }) {
  const { t } = useTranslation()
  return (
    <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap select-text text-meta" data-testid="conflict-diff" aria-label={`${t('desk.disk')} → ${t('desk.mine')}`}>
      {diffLines(disk, mine).flatMap((d, i) =>
        // A chunk of several lines gets its sign on every line, not only the first.
        d.value
          .replace(/\n$/, '')
          .split('\n')
          .map((line, j) => (
            <span key={`${i}-${j}`} className={d.added ? 'text-mastered' : d.removed ? 'text-danger' : 'text-fg-3'}>
              {d.added ? '+ ' : d.removed ? '− ' : '  '}
              {line}
              {'\n'}
            </span>
          ))
      )}
    </pre>
  )
}

/** R-DESK-06 / R-DESK-07: the file changed under an unsaved draft; compare, keep mine, or take the file's version. */
export function ConflictBar({
  disk,
  mine,
  testId,
  onOverwrite,
  onDiscard,
  facts = []
}: {
  disk: string
  mine: string
  testId?: string
  onOverwrite: () => void
  onDiscard: () => void
  /** The fields other than the text, as the file has them and as the draft has them; only the ones that differ are shown. */
  facts?: { label: string; disk: string; mine: string }[]
}) {
  const { t } = useTranslation()
  const [comparing, setComparing] = useState(false)
  // Dropping a draft cannot be taken back, so it asks.
  const [asking, setAsking] = useState(false)
  const differing = facts.filter((f) => f.disk !== f.mine)
  return (
    <div role="alert" className="border-l-[3px] border-exploring bg-inset rounded p-2" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{t('desk.conflict')}</span>
        <span className="flex gap-1.5">
          <button className="l-btn px-2" aria-pressed={comparing} onClick={() => setComparing((c) => !c)}>
            {t('desk.compare')}
          </button>
          <button className="l-btn l-btn-primary px-2" onClick={onOverwrite}>
            {t('desk.overwrite')}
          </button>
          <button className="l-btn l-btn-subtle px-2" onClick={() => setAsking(true)}>
            {t('desk.reload')}
          </button>
        </span>
      </div>
      {asking && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-danger" role="alert" data-testid="discard-ask">
          <span>{t('desk.discardAsk')}</span>
          <button className="l-btn l-btn-sm" autoFocus onClick={() => setAsking(false)}>
            {t('desk.cancel')}
          </button>
          <button className="l-btn l-btn-danger l-btn-sm" onClick={onDiscard}>
            {t('desk.reload')}
          </button>
        </div>
      )}
      {comparing && differing.length > 0 && (
        <dl className="mt-2 m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-meta" data-testid="conflict-facts" aria-label={t('desk.metaChanges')}>
          {differing.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-fg-3">{f.label}</dt>
              <dd className="m-0 break-words">
                <span className="text-danger">− {f.disk || '∅'}</span> <span className="text-mastered">+ {f.mine || '∅'}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {comparing && <Compare disk={disk} mine={mine} />}
    </div>
  )
}

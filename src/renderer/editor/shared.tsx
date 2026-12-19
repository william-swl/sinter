import { diffLines } from 'diff'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Citation } from '../../shared/workspace'
import { Combobox } from '../ui/Combobox'
import { onEscape } from '../ui/menu'
import { useDrafts } from './drafts'

/** Opens `id`'s editor in edit mode with the cursor in its title when the draft prompt asks for it (now, or as soon as the tab is there). */
export function useTitleFocus(id: string, setMode: (mode: 'edit') => void, field: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const run = () => {
      if (useDrafts.getState().focus !== id) return
      useDrafts.setState({ focus: undefined })
      setMode('edit')
      requestAnimationFrame(() => field.current?.focus())
    }
    run()
    return useDrafts.subscribe(run)
  }, [id, setMode, field])
}

/** The `[^source#chunk]` anchors of a text, checked against the current cache, while `active`. */
export function useCitations(text: string, active: boolean): Citation[] {
  // What was found is kept with the text it was found for: after an edit, badges of the old text are not shown until the new check is in.
  const [found, setFound] = useState<{ text: string; items: Citation[] }>({ text: '', items: NO_CITATIONS })
  useEffect(() => {
    if (!active) return
    let live = true
    // Typing asks for the check once the text has been still for a moment, not on every key.
    const timer = setTimeout(() => {
      void window.sinter.source.citations(text).then(
        (c) => live && setFound({ text, items: c }),
        () => live && setFound({ text, items: NO_CITATIONS })
      )
    }, CITATION_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [active, text])
  // With the preview closed nothing is shown, and nothing from an earlier text lingers when it opens again.
  return active && found.text === text ? found.items : NO_CITATIONS
}
const CITATION_DELAY_MS = 150
const NO_CITATIONS: Citation[] = []

/** R-DESK-06: choose the sources something relates to, by file name; a file that no longer exists stays listed (struck through, flagged) so it can be removed. */
export function RelatedRaw({ value, files, onChange }: { value: string[]; files: string[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation()
  return (
    <div data-testid="related-raw" className="text-meta text-fg-2">
      <span>{t('desk.related')}</span>
      <div className="mt-1">
        <Combobox label={t('desk.related')} placeholder={t('desk.pickRelated')} missingTip={t('desk.relatedMissing')} fallbackLabel={(f) => f.split('/').pop() ?? f} options={files.map((f) => ({ value: f, label: f.split('/').pop() ?? f }))} value={value} onChange={onChange} />
      </div>
    </div>
  )
}

/** R-DESK-07: choose related concepts by title, with search; an id that no longer exists stays listed (flagged) so it can be removed. */
export function RelatedConcepts({ value, concepts, onChange }: { value: string[]; concepts: { id: string; title: string }[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation()
  return (
    <div data-testid="related-concepts" className="text-meta text-fg-2">
      <span>{t('claims.relatedConcepts')}</span>
      <div className="mt-1">
        <Combobox label={t('claims.relatedConcepts')} placeholder={t('desk.pickConcepts')} missingTip={t('desk.relatedMissing')} options={concepts.map((c) => ({ value: c.id, label: c.title }))} value={value} onChange={onChange} />
      </div>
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
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-danger" role="alert" data-testid="discard-ask" onKeyDown={onEscape(() => setAsking(false))}>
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

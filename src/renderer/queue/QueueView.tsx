import { openWeb } from '../browser/BrowserTab'
import { nested } from './nesting'
import { useTranslation } from 'react-i18next'
import { Archive, ArchiveRestore, Pin, PinOff } from 'lucide-react'
import { useClaimDraft } from '../claims/draft'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'

export function QueueView() {
  const { t } = useTranslation()
  const queue = useLearning((s) => s.queue)
  const filter = useLearning((s) => s.queueFilter)
  const concepts = useWorkspace((s) => s.view?.concepts)
  const groups = new Map<string | null, typeof queue>()
  for (const q of queue) {
    if (q.archived !== (filter === 'archived')) continue
    const items = groups.get(q.parent_concept_id) ?? []
    items.push(q)
    groups.set(q.parent_concept_id, items)
  }
  const api = window.sinter.queue
  return (
    <div className="p-2 space-y-3 text-ui">
      <div className="flex gap-1">
        {(['active', 'archived'] as const).map((f) => (
          <button
            key={f}
            className="l-btn px-2 aria-pressed:bg-ink/10"
            aria-pressed={filter === f}
            onClick={() => useLearning.getState().setFilter(f)}
          >
            {t('queue.' + f)}
          </button>
        ))}
      </div>
      {!groups.size && <div className="p-6 text-center text-fg-3">{t('right.queueEmpty')}</div>}
      {Array.from(groups, ([id, items]) => (
        <section key={id ?? ''} className="space-y-2">
          <h3 className="text-meta text-fg-2 truncate">
            {concepts?.find((c) => c.id === id)?.title ?? id ?? t('queue.general')} · {items.length}
          </h3>
          {nested(
            items.sort(
              (a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.status === 'suspected_resolved') - Number(a.status === 'suspected_resolved')
            )
          ).map(({ q, depth }) => {
            const PinIcon = q.pinned ? PinOff : Pin
            const ArchiveIcon = q.archived ? ArchiveRestore : Archive
            const evidence = q.suspected_evidence
            const explore = () => useLearning.getState().explore(q.id)
            return (
              <article
                key={q.id}
                style={{ marginLeft: Math.min(4, depth) * 12 }}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.metaKey && e.key === 'Enter' && q.status !== 'resolved') {
                    e.preventDefault()
                    void explore()
                  }
                }}
                className="rounded-lg border border-line bg-canvas p-2.5 space-y-2 break-words"
              >
                <div className="flex items-center gap-1">
                  <span className="text-meta mr-auto rounded bg-ink/5 px-1.5">{t('queue.' + q.status)}</span>
                  <button
                    className="l-btn"
                    aria-label={t(q.pinned ? 'queue.unpin' : 'queue.pin')}
                    onClick={() => void api.setFlags(q.id, { pinned: !q.pinned })}
                  >
                    <PinIcon size={13} />
                  </button>
                  <button
                    className="l-btn"
                    aria-label={t(q.archived ? 'queue.restore' : 'queue.archive')}
                    onClick={() => void api.setFlags(q.id, { archived: !q.archived })}
                  >
                    <ArchiveIcon size={13} />
                  </button>
                </div>
                <p className="select-text">{q.question}</p>
                {q.source === 'claim_challenge' && q.source_ref && (
                  <div className="flex flex-wrap items-center gap-2 text-meta" data-testid="challenge-badge">
                    <span className="px-1.5 rounded bg-ink/5 border border-ink/10">{t('claims.queue.challenge')}</span>
                    {q.impact && <span>{t('claims.queue.impact', { level: t(`claims.queue.level.${q.impact}`) })}</span>}
                    {q.conflict_flag && <span className="text-review">{t('claims.queue.conflict')}</span>}
                    <button
                      className="text-accent-soft"
                      onClick={() => useLearning.getState().show({ id: q.source_ref!.id_or_url, title: q.source_ref!.id_or_url, data: 'claim' })}
                    >
                      {t('claims.list.open')} ↗
                    </button>
                  </div>
                )}
                {q.source_ref?.type === 'browser' && (
                  <button className="text-meta text-accent-soft truncate max-w-full" onClick={() => openWeb(q.source_ref!.id_or_url)}>
                    {q.source_ref.id_or_url} ↗
                  </button>
                )}
                {q.parent_session_id && (
                  <button className="text-meta text-accent-soft" onClick={() => void useLearning.getState().openSession(q.parent_session_id!)}>
                    {t('desk.parent')} ↗
                  </button>
                )}
                {q.status === 'suspected_resolved' && (
                  <div className="rounded bg-exploring/10 p-2">
                    {evidence && (
                      <p className="select-text">
                        {Math.round(evidence.confidence * 100)}% · {evidence.draft_answer}
                      </p>
                    )}
                    <button className="l-btn px-2 text-mastered" onClick={() => void api.confirm(q.id)}>
                      {t('queue.confirm')}
                    </button>
                    <button className="l-btn px-2" onClick={() => void api.reject(q.id)}>
                      {t('queue.reject')}
                    </button>
                  </div>
                )}
                {q.status === 'resolved' && (
                  <div className="border-t border-line-subtle pt-1 text-meta">
                    <button
                      className="l-btn text-accent-soft"
                      onClick={() => useClaimDraft.getState().open({ origin: 'question', text: [q.question, evidence?.draft_answer].filter(Boolean).join('\n\n').slice(0, 8000) })}
                    >
                      {t('claims.draft.action')}
                    </button>
                  </div>
                )}
                {q.status !== 'resolved' && (
                  <div className="flex items-center justify-between border-t border-line-subtle pt-1 text-meta">
                    <span title={q.parent_summary}>{q.parent_session_id && t(q.parent_summary_finalized ? 'queue.final' : 'queue.temp')}</span>
                    <button className="l-btn text-accent-soft" onClick={() => void explore()}>
                      {t('queue.explore')} ↗
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </section>
      ))}
    </div>
  )
}

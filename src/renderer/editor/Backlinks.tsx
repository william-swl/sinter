import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openRawFile } from '../source/open'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'

/** R-DESK-18: what the page points at — related concepts and files — as chips that open them; a file that is gone is struck through. */
export function ReadRelated({ concepts, raw }: { concepts: string[]; raw: string[] }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const ingest = useLearning((s) => s.ingest)
  if (!view || (!concepts.length && !raw.length)) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-meta" data-testid="read-related">
      {concepts.map((id) => {
        const c = view.concepts.find((x) => x.id === id)
        return c ? (
          <button key={id} type="button" className="px-2 rounded-full bg-[var(--bg-selected)] hover:text-fg" onClick={() => useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' })}>
            {c.title}
          </button>
        ) : (
          <span key={id} className="px-2 rounded-full border border-line-subtle line-through text-fg-3" title={t('desk.relatedMissing')}>
            {id}
          </span>
        )
      })}
      {raw.map((file) => {
        const f = view.raw.find((x) => x.file === file)
        return f ? (
          <button key={file} type="button" className="px-2 rounded-full bg-[var(--bg-selected)] hover:text-fg" onClick={() => void openRawFile(f.file, f.name, { indexed: f.indexed, busy: ingest.some((i) => i.file === f.file), t })}>
            {f.name}
          </button>
        ) : (
          <span key={file} className="px-2 rounded-full border border-line-subtle line-through text-fg-3" data-testid="source-deleted" title={t('desk.relatedMissing')}>
            {file} · {t('desk.sourceDeleted')}
          </span>
        )
      })}
    </div>
  )
}

/** R-DESK-18: the claims, open questions and sessions that belong to a concept, in one foldable list at the foot of its page. */
export function Backlinks({ conceptId }: { conceptId: string }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const queue = useLearning((s) => s.queue)
  // R-DESK-18: starting an exploration takes a moment; while it is on its way the same question cannot be started again.
  // Open or folded follows the person's choice once they make one; until then it opens when there is something to show.
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const [starting, setStarting] = useState<Set<string>>(new Set())
  if (!view) return null
  const claims = view.claims.filter((c) => c.related_concepts.includes(conceptId))
  const questions = queue.filter((q) => q.parent_concept_id === conceptId && !q.archived && q.status !== 'resolved')
  const sessions = queue
    .filter((q) => q.parent_concept_id === conceptId && q.session_id)
    .map((q) => view.sessions.find((s) => s.id === q.session_id))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i)
  const total = claims.length + questions.length + sessions.length
  const section = (label: string, items: { key: string; text: string; onOpen: () => void; busy?: boolean }[]) =>
    items.length > 0 && (
      <div>
        <div className="mt-2 mb-0.5 text-xs text-fg-3">{label}</div>
        {items.map((i) => (
          <button key={i.key} type="button" title={i.text} disabled={i.busy} aria-busy={i.busy} className="block w-full truncate rounded px-1.5 py-1 text-left text-dense hover:bg-hover disabled:opacity-60" onClick={i.onOpen}>
            {i.busy ? `${t('queue.opening')} ` : ''}
            {i.text}
          </button>
        ))}
      </div>
    )
  return (
    <details open={userOpen ?? total > 0} className="rounded-lg border border-line-subtle p-2.5" data-testid="backlinks">
      <summary
        className="cursor-pointer select-none text-ui font-medium"
        // Only a click is the person's choice; the list opening by itself when something appears must not count as one.
        onClick={(e) => {
          e.preventDefault()
          setUserOpen(!(userOpen ?? total > 0))
        }}
      >
        {t('desk.backlinks')} <span className="font-mono-num text-meta text-fg-3">{total}</span>
      </summary>
      {total === 0 && <p className="mt-1 text-fg-3 text-dense">{t('desk.backlinksNone')}</p>}
      {section(
        t('desk.backClaims'),
        claims.map((c) => ({ key: c.id, text: c.title, onOpen: () => useLearning.getState().show({ id: c.id, title: c.title, data: 'claim' }) }))
      )}
      {section(
        t('desk.backQuestions'),
        questions.map((q) => ({
          key: q.id,
          text: q.question,
          busy: starting.has(q.id),
          onOpen: () => {
            if (starting.has(q.id)) return
            setStarting((s) => new Set(s).add(q.id))
            void useLearning
              .getState()
              .explore(q.id)
              .catch(() => toast({ tone: 'warn', title: t('exploreFailed') }))
              .finally(() =>
                setStarting((s) => {
                  const next = new Set(s)
                  next.delete(q.id)
                  return next
                })
              )
          }
        }))
      )}
      {section(
        t('desk.backSessions'),
        sessions.map((s) => ({ key: s.id, text: s.title, onOpen: () => void useLearning.getState().openSession(s.id) }))
      )}
    </details>
  )
}

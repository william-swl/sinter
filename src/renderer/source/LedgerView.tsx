import { CircleAlert, Info } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TIERS, type LedgerEntry, type LedgerState, type Tier } from '../../shared/sources'
import { toast } from '../store/toasts'
import { onEscape } from '../ui/menu'
import { TagInput } from '../ui/TagInput'

/**
 * One ledger line. The domains text is what the file says until the person types; Enter or leaving the box saves it, Escape
 * puts the saved text back. Deleting asks in the row first (R-SRC-01).
 */
function LedgerRow({ rowId, entry, duplicate, onChange, onDelete }: { rowId: number; entry: LedgerEntry; duplicate: boolean; onChange: (patch: Partial<LedgerEntry>) => Promise<boolean>; onDelete: () => void }) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  // The match is edited in place; Enter or leaving the box saves it, Escape puts the saved text back.
  const [match, setMatch] = useState<string | null>(null)
  const duplicateId = useId()
  const deleteButton = useRef<HTMLButtonElement>(null)
  // Backing out of the delete question puts the focus back on the button that asked it.
  const closeAsk = () => {
    setAsking(false)
    requestAnimationFrame(() => deleteButton.current?.focus())
  }
  // Enter and the blur that follows it both ask to save; while one save is on its way the other is ignored.
  const committing = useRef(false)
  const commitMatch = async () => {
    if (match === null || committing.current) return
    const next = match.trim()
    if (!next || next === entry.match) return setMatch(null)
    committing.current = true
    try {
      if (await onChange({ match: next })) setMatch(null)
    } finally {
      committing.current = false
    }
  }
  return (
    <tr data-row-id={rowId} data-testid="ledger-row" className="border-t border-line-subtle align-top">
      <td className="px-2 py-1">
        <input
          aria-label={`${t('sources.ledger.col.match')} · ${entry.match}`}
          className="l-input !mt-0 font-mono-num"
          value={match ?? entry.match}
          aria-describedby={duplicate ? duplicateId : undefined}
          onChange={(ev) => setMatch(ev.target.value)}
          onBlur={() => void commitMatch()}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' && !ev.nativeEvent.isComposing) void commitMatch()
            if (ev.key === 'Escape') {
              setMatch(null)
              ev.stopPropagation()
            }
          }}
        />
        {duplicate && (
          <span id={duplicateId} className="block mt-0.5 text-2xs text-review" data-testid="ledger-duplicate">
            {t('sources.ledger.duplicate')}
          </span>
        )}
      </td>
      <td className="px-2 py-1">
        <select aria-label={t('sources.ledger.col.tier')} className="l-select !mt-0 !w-auto" value={entry.tier} onChange={(ev) => onChange({ tier: ev.target.value as Tier })}>
          {TIERS.map((x) => (
            <option key={x} value={x}>
              {t(`sources.tier.${x}`)}
            </option>
          ))}
        </select>
      </td>
      <td className="px-2 py-1">
        <TagInput label={`${t('sources.ledger.col.domains')} · ${entry.match}`} placeholder={t('sources.ledger.col.domains')} value={entry.domains} onChange={(domains) => onChange({ domains })} />
      </td>
      <td className="px-2 py-1 whitespace-nowrap">
        {asking ? (
          <span className="inline-flex items-center gap-1.5" role="alert" onKeyDown={(e) => onEscape(closeAsk)(e)}>
            <span className="text-meta text-danger">{t('sources.ledger.deleteAsk')}</span>
            <button className="l-btn l-btn-danger l-btn-sm" onClick={onDelete}>
              {t('sources.ledger.delete')}
            </button>
            <button className="l-btn l-btn-subtle l-btn-sm" autoFocus onClick={closeAsk}>
              {t('settings.cancel')}
            </button>
          </span>
        ) : (
          <button ref={deleteButton} className="l-btn l-btn-subtle l-btn-sm" onClick={() => setAsking(true)}>
            {t('sources.ledger.delete')}
          </button>
        )}
      </td>
    </tr>
  )
}

/** R-SRC-01: edit the global ledger. A broken file keeps the last valid entries and says why. */
export function LedgerView() {
  const { t } = useTranslation()
  const [state, setState] = useState<LedgerState | null>(null)
  const [match, setMatch] = useState('')
  const [tier, setTier] = useState<Tier>('primary')
  const [domains, setDomains] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [rowIds, setRowIds] = useState<number[]>([])
  const nextId = useRef(0)
  const table = useRef<HTMLTableSectionElement>(null)
  // What each row looked like when its id was given: a row keeps its id through an edit or a removal elsewhere in the list.
  const prior = useRef<{ id: number; key: string }[]>([])
  const matchBox = useRef<HTMLInputElement>(null)
  const searchBox = useRef<HTMLInputElement>(null)
  // Saves run one after another, each changing what the one before saved, so two quick edits cannot overwrite each other.
  const latest = useRef<LedgerEntry[]>([])
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    let live = true
    const receive = (next: LedgerState) => {
      // Rows that read the same keep their id first; what is left over (an edited row) takes the id of a row that went, in order; the rest are new.
      const keys = next.entries.map((e) => JSON.stringify(e))
      const free = prior.current.map(() => true)
      const ids: (number | null)[] = keys.map((key) => {
        const at = prior.current.findIndex((p, k) => free[k] && p.key === key)
        if (at < 0) return null
        free[at] = false
        return prior.current[at]!.id
      })
      // An edited row is most likely still where it was.
      ids.forEach((id, k) => {
        if (id === null && free[k]) {
          free[k] = false
          ids[k] = prior.current[k]!.id
        }
      })
      const spare = prior.current.filter((_, k) => free[k]).map((p) => p.id)
      const assigned = ids.map((id) => id ?? spare.shift() ?? nextId.current++)
      prior.current = assigned.map((id, k) => ({ id, key: keys[k]! }))
      latest.current = next.entries
      setRowIds(assigned)
      setState(next)
    }
    void window.sinter.sources.ledger().then(
      (s) => live && (receive(s), setFailed(false)),
      () => live && setFailed(true)
    )
    const off = window.sinter.on('sources:ledgerChanged', receive)
    return () => {
      live = false
      off()
    }
  }, [attempt])
  if (!state)
    return failed ? (
      <div className="h-full grid place-items-center p-4 text-center" role="alert">
        <div>
          <p className="m-0 text-danger">{t('sources.ledger.loadFailed')}</p>
          <button className="l-btn mt-2 px-3" onClick={() => (setFailed(false), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </div>
      </div>
    ) : (
      <p className="p-4 text-fg-3" role="status">
        {t('desk.loading')}
      </p>
    )

  /** R-SRC-01: true when the ledger was really written; a failure says so and tells the caller to keep what was typed. */
  const persist = (change: (entries: LedgerEntry[]) => LedgerEntry[], saved?: () => void): Promise<boolean> => {
    const run = () => {
      const next = change(latest.current)
      return window.sinter.sources.saveLedger(next).then(
        // The row ids follow the entries in the same step, before the next queued change reads them.
        () => ((latest.current = next), saved?.(), true),
        () => (toast({ title: t('sources.ledger.saveFailed'), tone: 'warn' }), false)
      )
    }
    const job = saving.current.then(run, run)
    saving.current = job
    return job
  }
  const remove = async (index: number) => {
    const rows = Array.from(table.current?.rows ?? [])
    const at = rows.findIndex(row => row.dataset.rowId === String(rowIds[index]))
    const neighbor = rows[at + 1] ?? rows[at - 1]
    // With a search on, the box that filters the rows is the better place to land when no row is left beside the removed one.
    const id = rowIds[index]
    // The row is found by its id when the save runs, so a removal queued behind another still takes the row that was clicked.
    const saved = await persist((entries) => {
      const at = prior.current.findIndex((p) => p.id === id)
      return at < 0 ? entries : entries.filter((_, k) => k !== at)
    }, () => (prior.current = prior.current.filter((p) => p.id !== id)))
    if (saved) (neighbor?.querySelector('input') ?? (query ? searchBox.current : matchBox.current) ?? searchBox.current)?.focus()
  }
  const seen = new Map<string, number>()
  for (const e of state.entries) seen.set(e.match, (seen.get(e.match) ?? 0) + 1)
  const q = query.trim().toLowerCase()
  const split = (text: string) => text.split(/[,，]/).map((d) => d.trim()).filter(Boolean)
  const update = (i: number, patch: Partial<LedgerEntry>) => {
    const id = rowIds[i]
    return persist((entries) => {
      const at = prior.current.findIndex((p) => p.id === id)
      return entries.map((e, k) => (k === at ? { ...e, ...patch } : e))
    })
  }

  return (
    <div className="h-full overflow-y-auto p-4 space-y-3" data-testid="ledger-view">
      <div className="flex items-baseline gap-3">
        <h2 className="text-title font-semibold text-fg">{t('sources.ledger.title')}</h2>
        <span className="inline-flex text-fg-3" title={state.path} aria-label={t('sources.ledger.fileTip', { path: state.path })}>
          <Info className="w-3.5 h-3.5" />
        </span>
      </div>
      <p className="text-meta text-fg-2">{t('sources.ledger.help')}</p>
      {state.problem && (
        <div className="p-3 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04] flex gap-2" role="alert" data-testid="ledger-problem">
          <CircleAlert className="w-4 h-4 text-review shrink-0 mt-0.5" />
          <span className="text-dense text-fg-body">
            {state.problem.line ? t('sources.ledger.problemLine', { line: state.problem.line, message: state.problem.message }) : state.problem.message}{' '}
            {t('sources.ledger.keepsLast', { count: state.entries.length })}
          </span>
        </div>
      )}
      {state.entries.length > 0 && (
        <input ref={searchBox} className="l-input !mt-0" aria-label={t('sources.ledger.search')} placeholder={t('sources.ledger.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <div className="overflow-x-auto">
      <table className="w-full border-collapse text-dense">
        <thead>
          <tr>
            {['match', 'tier', 'domains', ''].map((h) => (
              <th key={h} className="px-2 py-1 bg-sidebar text-left font-medium text-fg-2">
                {h && t(`sources.ledger.col.${h}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={table}>
          {state.entries.map((e, i) =>
            q && !`${e.match} ${e.domains.join(' ')}`.toLowerCase().includes(q) ? null : (
              <LedgerRow key={rowIds[i]} rowId={rowIds[i]!} entry={e} duplicate={(seen.get(e.match) ?? 0) > 1} onChange={(patch) => update(i, patch)} onDelete={() => void remove(i)} />
            )
          )}
        </tbody>
      </table>
      </div>
      {state.entries.length === 0 && <p className="text-meta text-fg-3">{t('sources.ledger.empty')}</p>}
      {state.entries.length > 0 && q && !state.entries.some((e) => `${e.match} ${e.domains.join(' ')}`.toLowerCase().includes(q)) && <p className="text-meta text-fg-3">{t('sources.ledger.noMatch')}</p>}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (!match.trim() || adding) return
          setAdding(true)
          const sent = { match, domains }
          void persist((entries) => [...entries, { match: match.trim(), tier, domains: split(domains) }])
            .then((saved) => {
              if (!saved) return
              if (q && !`${match} ${split(domains).join(' ')}`.toLowerCase().includes(q)) toast({ tone: 'accent', title: t('ledgerHidden'), action: { label: t('left.clearFilter'), run: () => setQuery('') } })
              // Text typed while the save was on its way stays.
              setMatch((now) => (now === sent.match ? '' : now))
              setDomains((now) => (now === sent.domains ? '' : now))
            })
            .finally(() => setAdding(false))
        }}
      >
        <input ref={matchBox} aria-label={t('sources.ledger.col.match')} placeholder="example.org" className="l-input !mt-0 flex-1 min-w-32" value={match} onChange={(e) => setMatch(e.target.value)} />
        <select aria-label={t('sources.ledger.col.tier')} className="l-select !mt-0 !w-auto" value={tier} onChange={(e) => setTier(e.target.value as Tier)}>
          {TIERS.map((x) => (
            <option key={x} value={x}>
              {t(`sources.tier.${x}`)}
            </option>
          ))}
        </select>
        <input aria-label={t('sources.ledger.col.domains')} placeholder={t('sources.ledger.col.domains')} className="l-input !mt-0 flex-1 min-w-32" value={domains} onChange={(e) => setDomains(e.target.value)} />
        <button type="submit" className="l-btn px-3" disabled={adding || !match.trim()}>
          {t('sources.ledger.add')}
        </button>
      </form>
    </div>
  )
}

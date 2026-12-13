import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TIERS, type LedgerEntry, type LedgerState, type Tier } from '../../shared/sources'
import { toast } from '../store/toasts'

/** R-SRC-01: edit the global ledger. A broken file keeps the last valid entries and says why. */
export function LedgerView() {
  const { t } = useTranslation()
  const [state, setState] = useState<LedgerState | null>(null)
  const [match, setMatch] = useState('')
  const [tier, setTier] = useState<Tier>('primary')
  const [domains, setDomains] = useState('')

  useEffect(() => {
    let live = true
    void window.sinter.sources.ledger().then((s) => live && setState(s))
    const off = window.sinter.on('sources:ledgerChanged', (s) => setState(s))
    return () => {
      live = false
      off()
    }
  }, [])
  if (!state) return null

  const persist = (entries: LedgerEntry[]) => window.sinter.sources.saveLedger(entries).catch(() => toast({ title: t('sources.ledger.saveFailed'), tone: 'warn' }))
  const split = (text: string) => text.split(/[,，]/).map((d) => d.trim()).filter(Boolean)
  const update = (i: number, patch: Partial<LedgerEntry>) => void persist(state.entries.map((e, k) => (k === i ? { ...e, ...patch } : e)))

  return (
    <div className="h-full overflow-y-auto p-4 space-y-3" data-testid="ledger-view">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[16px] font-semibold text-fg">{t('sources.ledger.title')}</h2>
        <span className="font-mono-num text-meta text-fg-2">{state.path}</span>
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
      <table className="w-full border-collapse text-dense">
        <thead>
          <tr>
            {['match', 'tier', 'domains', ''].map((h) => (
              <th key={h} className="px-2 py-1 border border-line-subtle bg-sidebar text-left font-medium text-fg-2">
                {h && t(`sources.ledger.col.${h}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {state.entries.map((e, i) => (
            <tr key={`${e.match}-${i}`} data-testid="ledger-row">
              <td className="px-2 py-1 border border-line-subtle font-mono-num">{e.match}</td>
              <td className="px-2 py-1 border border-line-subtle">
                <select aria-label={t('sources.ledger.col.tier')} className="h-6 bg-canvas" value={e.tier} onChange={(ev) => update(i, { tier: ev.target.value as Tier })}>
                  {TIERS.map((x) => (
                    <option key={x} value={x}>
                      {t(`sources.tier.${x}`)}
                    </option>
                  ))}
                </select>
              </td>
              <td className="px-2 py-1 border border-line-subtle">
                <input
                  aria-label={t('sources.ledger.col.domains')}
                  className="h-6 w-full bg-canvas"
                  defaultValue={e.domains.join(', ')}
                  onBlur={(ev) => split(ev.target.value).join(',') !== e.domains.join(',') && update(i, { domains: split(ev.target.value) })}
                />
              </td>
              <td className="px-2 py-1 border border-line-subtle">
                <button className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void persist(state.entries.filter((_, k) => k !== i))}>
                  {t('sources.ledger.delete')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (!match.trim()) return
          void persist([...state.entries, { match: match.trim(), tier, domains: split(domains) }]).then(() => {
            setMatch('')
            setDomains('')
          })
        }}
      >
        <input aria-label={t('sources.ledger.col.match')} placeholder="example.org" className="h-7 flex-1 min-w-32 rounded border border-line-subtle bg-canvas px-2" value={match} onChange={(e) => setMatch(e.target.value)} />
        <select aria-label={t('sources.ledger.col.tier')} className="h-7 rounded border border-line-subtle bg-canvas px-1" value={tier} onChange={(e) => setTier(e.target.value as Tier)}>
          {TIERS.map((x) => (
            <option key={x} value={x}>
              {t(`sources.tier.${x}`)}
            </option>
          ))}
        </select>
        <input aria-label={t('sources.ledger.col.domains')} placeholder={t('sources.ledger.col.domains')} className="h-7 flex-1 min-w-32 rounded border border-line-subtle bg-canvas px-2" value={domains} onChange={(e) => setDomains(e.target.value)} />
        <button type="submit" className="l-btn h-7 px-3">
          {t('sources.ledger.add')}
        </button>
      </form>
    </div>
  )
}

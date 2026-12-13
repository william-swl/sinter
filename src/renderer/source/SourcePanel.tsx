import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DOUBTS, TIERS, type Doubt, type JudgementPatchInput, type SourceInfo, type Tier } from '../../shared/sources'

/** R-SRC-02: what Sinter knows about one source, and the user's override of it. */
export function SourcePanel({ file }: { file: string }) {
  const { t } = useTranslation()
  const [info, setInfo] = useState<SourceInfo | null>(null)
  const [domain, setDomain] = useState('')
  const [note, setNote] = useState('')

  const apply = useCallback((next: SourceInfo) => {
    setInfo(next)
    setDomain(next.resolved.judgement?.domain ?? '')
    setNote(next.resolved.note)
  }, [])
  useEffect(() => {
    let live = true
    const load = () =>
      window.sinter.sources
        .info(file)
        .then((next) => live && apply(next))
        .catch(() => live && setInfo(null))
    void load()
    const off = window.sinter.on('sources:ledgerChanged', () => void load())
    return () => {
      live = false
      off()
    }
  }, [file, apply])

  if (!info) return null
  const r = info.resolved
  const save = (patch: JudgementPatchInput) => void window.sinter.sources.setJudgement(file, patch).then(apply)
  const toggleDoubt = (d: Doubt) => save({ doubts: r.doubts.includes(d) ? r.doubts.filter((x) => x !== d) : [...r.doubts, d] })

  return (
    <section className="mt-4 p-3 rounded-lg border border-line-subtle space-y-2.5" data-testid="source-panel" aria-label={t('sources.panel.title')}>
      <div className="flex flex-wrap items-center gap-2 text-ui">
        <span className="font-medium text-fg">{t('sources.panel.tier')}</span>
        <select
          className="h-6 rounded border border-line-subtle bg-canvas px-1.5 text-meta"
          aria-label={t('sources.panel.tier')}
          value={r.judgement?.tier ?? ''}
          onChange={(e) => save({ tier: (e.target.value || null) as Tier | null })}
        >
          <option value="">{t('sources.panel.auto')}</option>
          {TIERS.map((x) => (
            <option key={x} value={x}>
              {t(`sources.tier.${x}`)}
            </option>
          ))}
        </select>
        <span className="text-meta text-fg-2" data-testid="source-tier-state">
          {r.tier ? `${t(`sources.tier.${r.tier}`)} · ${t(`sources.by.${r.tier_by}`, { match: r.ledger_match ?? '' })}` : t('sources.panel.needsVerification')}
        </span>
        {r.out_of_domain && <span className="px-1.5 rounded-full border border-review/40 bg-review/10 text-meta text-review">{t('sources.panel.outOfDomain')}</span>}
      </div>
      {info.ledgerProblem && (
        <div className="text-meta text-review" role="alert">
          {t('sources.panel.ledgerProblem')}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-meta">
        <label className="inline-flex items-center gap-1.5">
          <span className="text-fg-3">{t('sources.panel.domain')}</span>
          <input
            className="h-6 w-32 rounded border border-line-subtle bg-canvas px-1.5"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            onBlur={() => domain.trim() !== (r.judgement?.domain ?? '') && save({ domain: domain.trim() || null })}
          />
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={!!r.judgement?.out_of_domain} onChange={(e) => save({ out_of_domain: e.target.checked })} />
          {t('sources.panel.markOutOfDomain')}
        </label>
        {DOUBTS.map((d) => (
          <label key={d} className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={r.doubts.includes(d)} onChange={() => toggleDoubt(d)} />
            {t(`sources.doubt.${d}`)}
          </label>
        ))}
      </div>
      <input
        className="w-full h-6 rounded border border-line-subtle bg-canvas px-1.5 text-meta"
        aria-label={t('sources.panel.note')}
        placeholder={t('sources.panel.note')}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== r.note && save({ note })}
      />
    </section>
  )
}

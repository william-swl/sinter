import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'
import { DOUBTS, TIERS, type Doubt, type JudgementPatchInput, type SourceInfo, type Tier } from '../../shared/sources'

/**
 * R-SRC-02 / R-DESK-12: what Sinter knows about one source, and the user's override of it. It starts as one line (grade,
 * field, doubts) so the text underneath keeps the screen; "Edit judgement" opens the controls.
 */
export function SourcePanel({ file }: { file: string }) {
  const { t } = useTranslation()
  const [info, setInfo] = useState<SourceInfo | null>(null)
  const [domain, setDomain] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)

  const apply = useCallback((next: SourceInfo) => {
    setInfo(next)
    setDomain(next.resolved.judgement?.domain ?? '')
    setNote(next.resolved.note)
  }, [])
  const load = useCallback(
    () =>
      window.sinter.sources
        .info(file)
        .then(apply)
        .catch(() => setInfo(null)),
    [file, apply]
  )
  useEffect(() => {
    let live = true
    const reload = () => live && void load()
    reload()
    const off = window.sinter.on('sources:ledgerChanged', reload)
    return () => {
      live = false
      off()
    }
  }, [load])

  if (!info) return null
  const r = info.resolved
  // A save that fails says so, and the controls go back to what is really stored.
  const save = (patch: JudgementPatchInput) =>
    void window.sinter.sources.setJudgement(file, patch).then(apply, () => {
      toast({ tone: 'warn', title: t('sources.panel.saveFailed') })
      void load()
    })
  const toggleDoubt = (d: Doubt) => save({ doubts: r.doubts.includes(d) ? r.doubts.filter((x) => x !== d) : [...r.doubts, d] })

  return (
    <section className="mt-4 p-3 rounded-lg border border-line-subtle space-y-2.5" data-testid="source-panel" aria-label={t('sources.panel.title')}>
      <div className="flex flex-wrap items-center gap-2 text-ui">
        <span className="font-medium text-fg">{t('sources.panel.tier')}</span>
        <span className="text-meta text-fg-2" data-testid="source-tier-state">
          {r.tier ? `${t(`sources.tier.${r.tier}`)} · ${t(`sources.by.${r.tier_by}`, { match: r.ledger_match ?? '' })}` : t('sources.panel.needsVerification')}
        </span>
        {r.judgement?.domain && <span className="text-meta text-fg-2">· {r.judgement.domain}</span>}
        {r.out_of_domain && <span className="px-1.5 rounded-full border border-review/40 bg-review/10 text-meta text-review">{t('sources.panel.outOfDomain')}</span>}
        {r.doubts.length > 0 && (
          <span className="px-1.5 rounded-full border border-review/40 text-meta text-review" data-testid="source-doubts">
            {t('sources.panel.doubtCount', { count: r.doubts.length })}
          </span>
        )}
        <span className="flex-1" />
        <button type="button" className="l-btn l-btn-sm" aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
          {t(editing ? 'sources.panel.done' : 'sources.panel.edit')}
        </button>
      </div>
      {info.ledgerProblem && (
        <div className="text-meta text-review" role="alert">
          {t('sources.panel.ledgerProblem')}
        </div>
      )}
      {editing && (
        <>
          <label className="flex items-center gap-2 text-meta">
            <span className="text-fg-3">{t('sources.panel.tier')}</span>
            <select className="l-select !mt-0 !w-auto" aria-label={t('sources.panel.tier')} value={r.judgement?.tier ?? ''} onChange={(e) => save({ tier: (e.target.value || null) as Tier | null })}>
              <option value="">{t('sources.panel.auto')}</option>
              {TIERS.map((x) => (
                <option key={x} value={x}>
                  {t(`sources.tier.${x}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-3 text-meta">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-fg-3">{t('sources.panel.domain')}</span>
              <input
                className="l-input !mt-0 !w-32"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                onBlur={() => domain.trim() !== (r.judgement?.domain ?? '') && save({ domain: domain.trim() || null })}
              />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" className="l-check" checked={!!r.judgement?.out_of_domain} onChange={(e) => save({ out_of_domain: e.target.checked })} />
              {t('sources.panel.markOutOfDomain')}
            </label>
            {DOUBTS.map((d) => (
              <label key={d} className="inline-flex items-center gap-1.5">
                <input type="checkbox" className="l-check" checked={r.doubts.includes(d)} onChange={() => toggleDoubt(d)} />
                {t(`sources.doubt.${d}`)}
              </label>
            ))}
          </div>
          <input
            className="l-input !mt-0"
            aria-label={t('sources.panel.note')}
            placeholder={t('sources.panel.note')}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note !== r.note && save({ note })}
          />
        </>
      )}
    </section>
  )
}

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { claimSections } from '../../shared/claim-text'
import { parseChallenges } from '../../shared/challenges'
import type { ClaimDoc } from '../../shared/claims'
import { toast } from '../store/toasts'
import { Lamp } from './Lamp'

type Block = 'no_route' | 'family_missing' | 'compiler_family_unknown' | 'same_family'

/** R-AUD-06: the adversarial check of a claim, run by hand, with each challenge for you to decide. */
export function RigorPanel({ doc, reload }: { doc: ClaimDoc; reload: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const [block, setBlock] = useState<Block | null>(null)
  const [warn, setWarn] = useState(false)
  const [busy, setBusy] = useState(false)
  const challenges = parseChallenges(claimSections(doc.body)['Pending challenges'])
  const open = challenges.filter((c) => c.state === 'open')

  const run = async (confirm = false) => {
    setBusy(true)
    try {
      const r = await window.sinter.claims.runRigor(doc.id, confirm)
      setBlock(r.outcome === 'blocked' ? (r.block ?? 'no_route') : null)
      setWarn(r.outcome === 'evidence_warning')
      if (r.outcome === 'failed' || r.outcome === 'discarded') toast({ tone: 'warn', title: t(`claims.rigor.outcome.${r.outcome}`) })
      await reload()
    } finally {
      setBusy(false)
    }
  }
  const act = async (challenge_id: string, action: 'question' | 'archive' | 'ignore', note?: string) => {
    const outcome = await window.sinter.claims.handleChallenge({ id: doc.id, hash: doc.hash, challenge_id, action, ...(note ? { note } : {}) })
    if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
    await reload()
  }
  const verify = async () => {
    const outcome = await window.sinter.claims.markVerified({ id: doc.id, hash: doc.hash })
    if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.rigor.outcome.${outcome}`) })
    await reload()
  }

  return (
    <section className="p-3 rounded-lg border border-line-subtle space-y-2" data-testid="rigor-panel" aria-label={t('claims.rigor.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-ui">{t('claims.rigor.title')}</b>
        <Lamp kind="rigor" value={doc.rigor_light} />
        <span className="flex-1" />
        <button className="l-btn h-6 px-2 text-meta" disabled={busy} onClick={() => void run()}>
          {t('claims.rigor.run')}
        </button>
      </div>
      <p className="text-meta text-fg-2">{t('claims.rigor.help')}</p>
      {block && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-exploring bg-ink/[0.04] text-dense" data-testid="rigor-blocked">
          {t(`claims.rigor.block.${block}`)}
        </div>
      )}
      {warn && (
        <div role="alert" className="p-2 rounded border-l-[3px] border-exploring bg-ink/[0.04] text-dense space-y-1" data-testid="rigor-warning">
          <div>{t('claims.rigor.evidenceWarning')}</div>
          <button className="l-btn h-6 px-2 text-meta" onClick={() => void run(true)}>
            {t('claims.rigor.runAnyway')}
          </button>
        </div>
      )}
      <ul className="space-y-1.5">
        {challenges.map((c) => (
          <li key={c.id} className="p-2 rounded border border-line-subtle text-dense" data-testid="challenge">
            <div className="flex items-center gap-2 text-meta">
              <b>{t(`claims.rigor.kind.${c.kind}`)}</b>
              <span className="px-1.5 rounded-full border border-line-subtle">{t(`claims.rigor.state.${c.state}`)}</span>
            </div>
            <div className="my-1">{c.text}</div>
            {c.note && <div className="text-meta text-fg-2">{t('claims.rigor.rebuttal')}: {c.note}</div>}
            {c.state === 'open' && (
              <div className="flex gap-2">
                <button className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void act(c.id, 'question')}>
                  {t('claims.rigor.toQuestion')}
                </button>
                <button
                  className="l-btn l-btn-subtle h-6 px-2 text-meta"
                  onClick={() => {
                    const note = window.prompt(t('claims.rigor.rebuttalPrompt')) ?? ''
                    if (note.trim()) void act(c.id, 'archive', note)
                  }}
                >
                  {t('claims.rigor.archive')}
                </button>
                <button className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void act(c.id, 'ignore')}>
                  {t('claims.rigor.ignore')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {challenges.length > 0 && (
        <div className="flex items-center gap-3 text-meta text-fg-2">
          <span>{t('claims.rigor.verifyHint')}</span>
          <span className="flex-1" />
          <button className="l-btn h-6 px-2" disabled={open.length > 0 || doc.rigor_light === 'verified'} onClick={() => void verify()}>
            {t('claims.rigor.verify')}
          </button>
        </div>
      )}
    </section>
  )
}

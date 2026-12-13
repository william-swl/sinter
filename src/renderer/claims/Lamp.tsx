import { useTranslation } from 'react-i18next'
import type { EvidenceLight, RigorLight } from '../../shared/schema'

const TONE: Record<string, string> = { green: 'bg-mastered', yellow: 'bg-exploring', red: 'bg-danger', pending: 'bg-blind', untested: 'bg-blind', challenged: 'bg-exploring', verified: 'bg-mastered' }

/** A light always carries its words; colour alone never says what it means (R-DESK visual floor). */
export function Lamp({ kind, value }: { kind: 'evidence' | 'rigor'; value: EvidenceLight | RigorLight }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center gap-1.5 text-meta text-fg-2" data-testid={`lamp-${kind}`}>
      <i className={`w-2 h-2 rounded-full ${TONE[value]}`} aria-hidden />
      {t(kind === 'rigor' ? 'claims.rigorLabel' : 'claims.evidence')}: {t(`claims.light.${value}`)}
    </span>
  )
}

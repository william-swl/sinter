import { useTranslation } from 'react-i18next'
import type { ConceptStatus } from '../../shared/schema'

/** Concept mastery icons, ported verbatim from the prototype's statusIconSvg. */
export function StatusIcon({ status, size = 13 }: { status: ConceptStatus; size?: number }) {
  const { t } = useTranslation()
  // The mastery is told in words too, so the shape and colour are not the only carrier.
  const label = t(`desk.${status}`)
  const common = { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', role: 'img', 'aria-label': label }
  if (status === 'mastered')
    return (
      <svg {...common} className="shrink-0 text-mastered">
        <title>{label}</title>
        <circle cx="8" cy="8" r="6" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" />
        <path d="M5.5 8.1L7.2 9.8L10.7 6.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  if (status === 'exploring')
    return (
      <svg {...common} className="shrink-0 text-exploring">
        <title>{label}</title>
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 2 A6 6 0 0 1 14 8 L8 8 Z" fill="currentColor" />
      </svg>
    )
  if (status === 'needs_review')
    return (
      <svg {...common} className="shrink-0 text-review">
        <title>{label}</title>
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="8" r="2.2" fill="currentColor" />
      </svg>
    )
  return (
    <svg {...common} className="shrink-0 text-blind">
        <title>{label}</title>
      <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.3" strokeDasharray="2.4 2.2" />
    </svg>
  )
}

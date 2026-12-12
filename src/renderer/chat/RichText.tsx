import { Fragment } from 'react'
import type { Citation } from '../../shared/workspace'

/** Minimal Markdown plus readable citations, rendered as React nodes (no HTML injection). */
export function RichText({
  text,
  citations = [],
  onCitation
}: {
  text: string
  citations?: Citation[]
  onCitation?: (citation: Citation) => void
}) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\^[^\]]+#[^\]\s]+\])/g)
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
          return (
            <strong key={i} className="font-semibold text-fg">
              {part.slice(2, -2)}
            </strong>
          )
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
          return (
            <code key={i} className="font-mono-num text-dense px-1 py-0.5 rounded bg-ink/8 text-accent-soft">
              {part.slice(1, -1)}
            </code>
          )
        if (part.startsWith('[^') && part.endsWith(']')) {
          const citation = citations.find((c) => c.raw === part)
          if (!citation) return <span key={i} className="font-mono-num text-meta text-fg-3">{part}</span>
          const stale = citation.status !== 'valid'
          return (
            <button
              key={i}
              type="button"
              className={`font-mono-num text-meta underline decoration-dotted underline-offset-2 ${
                stale ? 'text-review hover:text-review' : 'text-accent-fg hover:text-accent-soft'
              }`}
              title={stale ? citation.status : citation.source}
              data-testid="citation"
              onClick={() => onCitation?.(citation)}
            >
              {part}
            </button>
          )
        }
        return <Fragment key={i}>{part}</Fragment>
      })}
    </>
  )
}

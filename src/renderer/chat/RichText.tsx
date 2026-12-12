import { Fragment } from 'react'

/** Minimal Markdown: **bold** and `code`, as in the prototype; rendered as React nodes (no HTML injection). */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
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
        return <Fragment key={i}>{part}</Fragment>
      })}
    </>
  )
}

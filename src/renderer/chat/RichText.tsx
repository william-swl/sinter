import 'katex/dist/katex.min.css'
import { Children, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { Citation } from '../../shared/workspace'

const CITATION = /\[\^[^\]\s]+#[^\]\s]+\]/g
const MARK = '#sinter-cite-'

/** Each readable anchor becomes a link to `#sinter-cite-<n>`, so Markdown never mistakes `[^…]` for a footnote. */
export function markCitations(text: string): { text: string; anchors: string[] } {
  const anchors: string[] = []
  const marked = text.replace(CITATION, (raw) => `[cite](${MARK}${anchors.push(raw) - 1})`)
  return { text: marked, anchors }
}

/** R-CTX-06 / R-ING-14: Markdown (GitHub flavour) with LaTeX and clickable citations, rendered as React nodes — no HTML is ever injected. */
export function RichText({
  text,
  citations = [],
  onCitation
}: {
  text: string
  citations?: Citation[]
  onCitation?: (citation: Citation) => void
}) {
  const { text: marked, anchors } = markCitations(text)
  const components: Components = {
    a({ href, children }: ComponentProps<'a'>) {
      if (href?.startsWith(MARK)) {
        const raw = anchors[Number(href.slice(MARK.length))] ?? ''
        const citation = citations.find((c) => c.raw === raw)
        if (!citation) return <span className="font-mono-num text-meta text-fg-3">{raw}</span>
        const stale = citation.status !== 'valid'
        return (
          <button
            type="button"
            className={`font-mono-num text-meta underline decoration-dotted underline-offset-2 ${stale ? 'text-review hover:text-review' : 'text-accent-fg hover:text-accent-soft'}`}
            title={stale ? citation.status : citation.source}
            data-testid="citation"
            onClick={() => onCitation?.(citation)}
          >
            {raw}
          </button>
        )
      }
      // Only https links open (in the system browser); the window never navigates away from the app.
      return href?.startsWith('https://') ? (
        <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent-fg underline underline-offset-2">
          {children}
        </a>
      ) : (
        <span>{children}</span>
      )
    },
    h1: ({ children }) => <h3 className="mt-3 mb-1 text-[17px] font-semibold text-fg">{children}</h3>,
    h2: ({ children }) => <h4 className="mt-3 mb-1 text-[15px] font-semibold text-fg">{children}</h4>,
    h3: ({ children }) => <h5 className="mt-2 mb-1 text-[14px] font-semibold text-fg">{children}</h5>,
    h4: ({ children }) => <h6 className="mt-2 mb-1 text-[13px] font-semibold text-fg">{children}</h6>,
    p: ({ children }) => <p className="my-1.5">{children}</p>,
    ul: ({ children }) => <ul className="my-1.5 pl-5 list-disc space-y-0.5">{children}</ul>,
    ol: ({ children }) => <ol className="my-1.5 pl-5 list-decimal space-y-0.5">{children}</ol>,
    blockquote: ({ children }) => <blockquote className="my-2 pl-3 border-l-2 border-line text-fg-body">{children}</blockquote>,
    hr: () => <hr className="my-3 border-line-subtle" />,
    strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
    table: ({ children }) => (
      <div className="my-2 overflow-x-auto">
        <table className="border-collapse text-dense">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="px-2.5 py-1 border border-line-subtle bg-inset text-left font-medium">{children}</th>,
    td: ({ children }) => <td className="px-2.5 py-1 border border-line-subtle align-top">{children}</td>,
    pre: ({ children }) => <pre className="my-2 p-2.5 rounded-lg border border-line-subtle bg-sunken overflow-x-auto font-mono-num text-dense leading-[1.5]">{children}</pre>,
    code({ className, children }) {
      // Inside a fenced block the parent <pre> carries the look; inline code gets its own chip.
      return isBlock(className, children) ? (
        <code className={className}>{children}</code>
      ) : (
        <code className="font-mono-num text-dense px-1 py-0.5 rounded bg-ink/8 text-accent-soft">{children}</code>
      )
    }
  }
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
      {marked}
    </ReactMarkdown>
  )
}

function isBlock(className: string | undefined, children: ReactNode): boolean {
  if (className?.startsWith('language-') || className?.includes('math')) return true
  return Children.toArray(children).some((c) => typeof c === 'string' && c.includes('\n'))
}

import { isMod } from '../../shared/shortcuts'
import 'katex/dist/katex.min.css'
import { Children, createContext, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { CITATION_ANCHOR as CITATION } from '../../shared/citations'
import type { Citation } from '../../shared/workspace'
import { openWeb } from '../browser/BrowserTab'
import { toast } from '../store/toasts'

const MARK = '#sinter-cite-'

// Code is left exactly as written: fenced blocks (an unclosed one, while the answer is still streaming, runs to the end) and `inline` spans.
const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/g

/** Each readable anchor outside code becomes a link to `#sinter-cite-<n>`, so Markdown never mistakes `[^…]` for a footnote. */
export function markCitations(text: string): { text: string; anchors: string[] } {
  const anchors: string[] = []
  const marked = text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(CITATION, (raw) => `[cite](${MARK}${anchors.push(raw) - 1})`)))
    .join('')
  return { text: marked, anchors }
}

/** The plain text inside rendered children, for copying a code block. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}

/** A code block with a copy button in its corner. */
function CodeBlock({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(textOf(children).replace(/\n$/, ''))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast({ tone: 'warn', title: t('chat.copyFailed') })
    }
  }
  return (
    <div className="relative group my-2">
      <pre className="p-2.5 rounded-lg border border-line-subtle bg-sunken overflow-x-auto font-mono-num text-dense leading-[1.5]">{children}</pre>
      <button
        type="button"
        className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded border border-line bg-elevated text-2xs text-fg-2 hover:text-fg opacity-70 group-hover:opacity-100 focus:opacity-100"
        onClick={() => void copy()}
        data-testid="copy-code"
      >
        {copied ? t('chat.copied') : t('chat.copy')}
      </button>
    </div>
  )
}

/** What a link needs from the answer around it; read through context so the component map below can be one stable object. */
const Cite = createContext<{ anchors: string[]; citations: Citation[]; onCitation?: (c: Citation) => void }>({ anchors: [], citations: [] })

function Anchor({ href, children }: ComponentProps<'a'>) {
  const { anchors, citations, onCitation } = useContext(Cite)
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
  // http(s) links open in Sinter's own browser (it keeps your sign-ins and can ingest the page); Alt or ⌘ opens the
  // system browser instead. The window itself never navigates away from the app, and other schemes are plain text.
  return href && /^https?:\/\//i.test(href) ? (
    <a
      href={href}
      rel="noreferrer noopener"
      title={href}
      className="text-accent-fg underline underline-offset-2"
      onClick={(e) => {
        e.preventDefault()
        if (e.altKey || isMod(e)) window.open(href, '_blank', 'noopener')
        else openWeb(href)
      }}
    >
      {children}
    </a>
  ) : (
    <span>{children}</span>
  )
}

// One object for the life of the page: a new object (or new component types) per render would make React rebuild the whole
// answer every time, losing the reader's text selection.
const components: Components = {
  a: Anchor,
  h1: ({ children }) => <h3 className="mt-3 mb-1 text-title font-semibold text-fg">{children}</h3>,
  h2: ({ children }) => <h4 className="mt-3 mb-1 text-title font-semibold text-fg">{children}</h4>,
  h3: ({ children }) => <h5 className="mt-2 mb-1 text-body font-semibold text-fg">{children}</h5>,
  h4: ({ children }) => <h6 className="mt-2 mb-1 text-body font-semibold text-fg">{children}</h6>,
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
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code({ className, children }) {
    // Inside a fenced block the parent <pre> carries the look; inline code gets its own chip.
    return isBlock(className, children) ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="font-mono-num text-dense px-1 py-0.5 rounded bg-ink/8 text-accent-soft">{children}</code>
    )
  }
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
  return (
    <Cite.Provider value={{ anchors, citations, ...(onCitation ? { onCitation } : {}) }}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
        {marked}
      </ReactMarkdown>
    </Cite.Provider>
  )
}

function isBlock(className: string | undefined, children: ReactNode): boolean {
  if (className?.startsWith('language-') || className?.includes('math')) return true
  return Children.toArray(children).some((c) => typeof c === 'string' && c.includes('\n'))
}

import { citationExcerpts, inflight } from './excerpts'
import { isMod } from '../../shared/shortcuts'
import 'katex/dist/katex.min.css'
import rehypeHighlight from 'rehype-highlight'
import { Children, createContext, isValidElement, memo, useCallback, useContext, useDeferredValue, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { CITATION_ANCHOR as CITATION } from '../../shared/citations'
import { splitInlineCode } from '../../shared/inline-code'
import type { Citation } from '../../shared/workspace'
import { openWeb } from '../browser/BrowserTab'
import { toast } from '../store/toasts'
import { useTimer } from '../ui/timer'

const MARK = '#sinter-cite-'


/** The fence in force: its character, its exact length and how far it was indented. */
type Fence = { ch: string; len: number; indent: number } | null

/**
 * One rule for fenced code, shared by block splitting and citation marking. A fence opens with three or more of ` or ~;
 * only a line of at least as many of the same character, with nothing after and at most three spaces deeper than the opening, closes it.
 */
function nextFence(fence: Fence, line: string): Fence {
  if (fence) {
    const close = /^( *)(`{3,}|~{3,})\s*$/.exec(line)
    return close && close[2]![0] === fence.ch && close[2]!.length >= fence.len && close[1]!.length <= fence.indent + 3 ? null : fence
  }
  const open = /^(\s*)(`{3,}|~{3,})/.exec(line)
  // A backtick fence's info string cannot contain a backtick: ```code``` on one line is an inline span.
  if (!open || (open[2]![0] === '`' && line.slice(open[0].length).includes('`'))) return null
  return { ch: open[2]![0]!, len: open[2]!.length, indent: open[1]!.length }
}

/** Each readable anchor outside code becomes a link to `#sinter-cite-<n>`, so Markdown never mistakes `[^…]` for a footnote. */
export function markCitations(text: string): { text: string; anchors: string[] } {
  const anchors: string[] = []
  let fence: Fence = null
  let math = false
  // Fenced blocks (an unclosed one, while the answer is still streaming, runs to the end) are left exactly as written.
  const marked = text
    .split('\n')
    .map((line) => {
      const before = fence
      // Inside a display formula a backtick or tilde is just a character: it opens no fence.
      if (!math) fence = nextFence(fence, line)
      if (before || fence) return line
      // A display formula is left as written, like code.
      if (line.trim() === '$$') {
        math = !math
        return line
      }
      if (math) return line
      // `inline` code spans (any run of backticks, closed by an equal run) are left exactly as written.
      return splitInlineCode(line)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(CITATION, (raw) => `[cite](${MARK}${anchors.push(raw) - 1})`)))
        .join('')
    })
    .join('\n')
  return { text: marked, anchors }
}

/** The plain text inside rendered children, for copying a code block. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}

/** The language a fenced block was marked with (`language-ts` → `ts`), if any. */
function languageOf(node: ReactNode): string {
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue
    const cls = (child.props as { className?: string }).className
    const m = /language-([\w+-]+)/.exec(cls ?? '')
    if (m) return m[1]!
  }
  return ''
}

/** A code block under a slim bar with its language and a copy button, so the first line is never covered. */
function CodeBlock({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const timer = useTimer()
  const lang = languageOf(children)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(textOf(children).replace(/\n$/, ''))
      setCopied(true)
      timer.set(() => setCopied(false), 1500)
    } catch {
      toast({ tone: 'warn', title: t('chat.copyFailed') })
    }
  }
  return (
    <div className="my-2 rounded-lg border border-line-subtle bg-sunken overflow-hidden">
      <div className="flex items-center justify-between px-2.5 h-6 border-b border-line-subtle bg-ink/[0.03] text-2xs text-fg-3">
        <span className="font-mono-num">{lang || 'text'}</span>
        <button type="button" className="hover:text-fg" onClick={() => void copy()} data-testid="copy-code">
          <span aria-live="polite">{copied ? t('chat.copied') : t('chat.copy')}</span>
        </button>
      </div>
      <pre className="p-2.5 overflow-x-auto font-mono-num text-dense leading-[1.5]">{children}</pre>
    </div>
  )
}

/** What a link needs from the answer around it; read through context so the component map below can be one stable object. */
const Cite = createContext<{ anchors: string[]; citations: Citation[]; onCitation?: (c: Citation) => void }>({ anchors: [], citations: [] })


/** A citation as a readable chip — the document and where in it — with the passage and its check on hover. */
function CitationChip({ citation, onOpen }: { citation: Citation; onOpen: ((c: Citation) => void) | undefined }) {
  const { t } = useTranslation()
  const [tip, setTip] = useState(false)
  const tipId = useId()
  const [excerpt, setExcerpt] = useState('')
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [offset, setOffset] = useState(0)
  const [width, setWidth] = useState(256)
  const [flip, setFlip] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const key = `${citation.source}#${citation.chunkId}`
  const live = useRef(true)
  useEffect(
    () => () => {
      live.current = false
    },
    []
  )
  const stale = citation.status !== 'valid'
  const name = citation.source.split('/').pop() ?? citation.source
  const label = citation.page !== null ? `${name} · p.${citation.page}` : name
  const place = useCallback(() => {
    // The tooltip opens upward when the chip is low in the window.
    const r = wrap.current?.getBoundingClientRect()
    if (!r) return
    setFlip(window.innerHeight - r.bottom < 160)
    const pane = wrap.current?.closest('[class*="overflow-y-auto"]')?.getBoundingClientRect()
    const left = Math.max(8, (pane?.left ?? 0) + 8)
    const right = Math.min(window.innerWidth, pane?.right ?? window.innerWidth) - 8
    // In a narrow pane the tooltip is as wide as the pane allows, never wider than its usual 256px.
    const width = Math.max(120, Math.min(256, right - left))
    setWidth(width)
    setOffset(Math.max(left, Math.min(r.left, right - width)) - r.left)
  }, [])
  // While the tooltip is open it follows the chip when the window is resized or the answer scrolls.
  useEffect(() => {
    if (!tip) return
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [tip, place])
  const show = () => {
    const excerpts = citationExcerpts
    const flight = inflight
    setTip(true)
    place()
    // What was read before is shown at once, and a failure from an earlier try is forgotten.
    const known = excerpts.get(key)
    if (known !== undefined) {
      setExcerpt(known)
      setState('idle')
      return
    }
    setExcerpt('')
    if (!stale) setState('loading')
    if (stale) return
    // The same passage cited many times is read once; a failure is forgotten, so the next hover asks again.
    let reading = flight.get(key)
    if (!reading) {
      reading = Promise.resolve(window.sinter.source.read(citation.source, citation.chunkId))
        .then((p) => {
          const whole = (p?.text ?? '').replace(/\s+/g, ' ').trim()
          // The three dots only appear when something was really cut off.
          const text = whole.length > 220 ? `${whole.slice(0, 220)}…` : whole
          excerpts.set(key, text)
          return text
        })
        .finally(() => flight.delete(key))
      flight.set(key, reading)
    }
    void reading.then(
      (text) => {
        if (live.current && excerpts === citationExcerpts) {
          setExcerpt(text)
          setState('idle')
        }
      },
      () => live.current && excerpts === citationExcerpts && setState('failed')
    )
  }
  return (
    <span ref={wrap} className="relative inline-block" onMouseEnter={show} onMouseLeave={() => setTip(false)} onFocus={show} onBlur={() => setTip(false)} onKeyDown={(e) => {
      // Escape puts the tooltip away without also closing whatever the chat sits in.
      if (e.key === 'Escape' && tip) {
        e.stopPropagation()
        setTip(false)
      }
    }}>
      <button
        type="button"
        className={`inline-flex items-center max-w-[220px] px-1.5 mx-0.5 rounded-full border text-meta align-baseline ${stale ? 'border-review/50 bg-review/10 text-review' : 'border-accent/30 bg-accent/10 text-accent-fg hover:text-accent-soft'}`}
        aria-label={`${label} (${citation.raw})`}
        aria-describedby={tip ? tipId : undefined}
        data-testid="citation"
        onClick={() => onOpen?.(citation)}
      >
        <span className="truncate">{label}</span>
      </button>
      {tip && (
        // The gap between chip and card is padding of the tooltip itself, so the pointer never leaves the chip's hover area on the way over.
        <span role="tooltip" id={tipId} style={{ left: offset, width }} className={`absolute z-30 max-w-[calc(100vw-16px)] ${flip ? 'bottom-full pb-1' : 'top-full pt-1'} text-xs leading-snug text-fg-2 whitespace-normal`}>
          <span className="block p-2 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]">
          <span className={`block font-medium ${stale ? 'text-review' : 'text-mastered'}`}>{stale ? t(`source.status.${citation.status}.title`) : t('source.verified')}</span>
          {excerpt ? <span className="block mt-1">{excerpt}</span> : state === 'loading' ? <span className="block mt-1 text-fg-3">{t('desk.loading')}</span> : state === 'failed' ? <span className="block mt-1 text-fg-3">{t('source.loadFailed')}</span> : null}
          </span>
        </span>
      )}
    </span>
  )
}

function Anchor({ href, children }: ComponentProps<'a'>) {
  const { anchors, citations, onCitation } = useContext(Cite)
  if (href?.startsWith(MARK)) {
    const raw = anchors[Number(href.slice(MARK.length))] ?? ''
    const citation = citations.find((c) => c.raw === raw)
    if (!citation) return <span className="font-mono-num text-meta text-fg-3">{raw}</span>
    return <CitationChip citation={citation} onOpen={onCitation} />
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

/**
 * Splits Markdown into top-level blocks at blank lines, so a block that is finished is not parsed (KaTeX, highlighting) again for every
 * new piece of a streamed reply. Conservative on purpose: a blank line inside a code fence or `$$` formula, or one followed by an
 * indented line, a list item, a quote or a table row, does not end the block, since those continue what came before.
 */
export function splitBlocks(text: string): string[] {
  const lines = text.split('\n')
  const blocks: string[] = []
  let current: string[] = []
  // The fence in force: its character and exact length. Only a line of at least that many of the same character, with nothing after, closes it.
  let fence: Fence = null
  let math = false
  const continues = (line: string) => /^\s/.test(line) || /^([-*+]|\d+[.)])\s/.test(line) || line.startsWith('>') || line.startsWith('|')
  // The next line with text after each line, found once from the end instead of by a fresh search at every blank line.
  const nextText: (string | undefined)[] = new Array(lines.length)
  let following: string | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    nextText[i] = following
    if (lines[i]!.trim() !== '') following = lines[i]
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!math) fence = nextFence(fence, line)
    if (!fence && line.trim() === '$$') math = !math
    current.push(line)
    if (fence || math || line.trim() !== '') continue
    // A blank line: the block ends here only when what follows starts something new.
    const next = nextText[i]
    if (next !== undefined && !continues(next)) {
      blocks.push(current.join('\n'))
      current = []
    }
  }
  if (current.length) blocks.push(current.join('\n'))
  return blocks
}

const Block = memo(
  function Block({ text, citations, onCitation }: { text: string; citations: Citation[]; onCitation: ((c: Citation) => void) | undefined }) {
    const { text: marked, anchors } = markCitations(text)
    return (
      <Cite.Provider value={{ anchors, citations, ...(onCitation ? { onCitation } : {}) }}>
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex, [rehypeHighlight, { detect: false, ignoreMissing: true }]]} components={components}>
          {marked}
        </ReactMarkdown>
      </Cite.Provider>
    )
  },
  // The handler is not compared: it only opens a citation and does not change what is drawn.
  (a, b) => a.text === b.text && a.citations === b.citations
)

/** R-CTX-06 / R-ING-14: Markdown (GitHub flavour) with LaTeX and clickable citations, rendered as React nodes — no HTML is ever injected. */
export function RichText({
  text,
  citations = EMPTY,
  onCitation
}: {
  text: string
  citations?: Citation[]
  onCitation?: (citation: Citation) => void
}) {
  // While text is arriving fast, the screen keeps the last drawn version and catches up when it can, instead of parsing every piece.
  const shown = useDeferredValue(text)
  return (
    <>
      {splitBlocks(shown).map((block, i) => (
        <Block key={i} text={block} citations={citations} onCitation={onCitation} />
      ))}
    </>
  )
}

const EMPTY: Citation[] = []

function isBlock(className: string | undefined, children: ReactNode): boolean {
  if (className?.startsWith('language-') || className?.includes('math')) return true
  return Children.toArray(children).some((c) => typeof c === 'string' && c.includes('\n'))
}

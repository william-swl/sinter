import { modLabel } from '../../shared/shortcuts'
import { usePage } from '../browser/BrowserTab'
import { useWorkspace } from '../store/workspace'
import { ArrowUp, Check, CircleAlert, Copy, CornerDownRight, MessageSquareQuote, Pencil, PlusCircle, RotateCw, Scale, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SOURCE_BUDGET_CHARS, type ChatMessage, type Citation, type SessionView } from '../../shared/workspace'
import { SourcePicker } from './SourcePicker'
import { useTimer } from '../ui/timer'
import { useFindHighlight } from '../ui/highlight'
import { useClaimDraft } from '../claims/draft'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { taskProblemText } from '../workspace/problems'
import { RichText } from './RichText'
import { Modal } from '../ui/Modal'
import { SelectionBar, type BarAction } from '../ui/SelectionBar'

const SLASH = [
  { name: '/q', key: 'chat.slashQ' },
  { name: '/claim', key: 'chat.slashClaim' }
] as const

function Avatar() {
  return <span className="w-4 h-4 rounded flex items-center justify-center bg-accent/20 text-accent-soft font-semibold text-2xs">S</span>
}

function TypingDots() {
  const { t } = useTranslation()
  return (
    <span className="flex items-center gap-1" aria-label={t('chat.typing')}>
      {[0, 0.16, 0.32].map((d) => (
        <span key={d} className="w-1.5 h-1.5 rounded-full bg-accent-fg pulse-dot" style={{ animationDelay: `${d}s` }} />
      ))}
    </span>
  )
}

function AssistantMessage({ session, message }: { session: SessionView; message: ChatMessage }) {
  const { t } = useTranslation()
  const retry = useLearning((s) => s.retry)
  const isLast = session.messages.at(-1)?.id === message.id
  const [copied, setCopied] = useState(false)
  const copyTimer = useTimer()
  const [confirmRegen, setConfirmRegen] = useState(false)
  // The question is about this reply being the last and nothing running; when either changes, it no longer applies.
  const [asked, setAsked] = useState({ busy: session.busy, isLast })
  if (asked.busy !== session.busy || asked.isLast !== isLast) {
    setAsked({ busy: session.busy, isLast })
    setConfirmRegen(false)
  }
  const [regenerating, setRegenerating] = useState(false)
  const regenBox = useRef<HTMLDivElement>(null)
  // The "regenerate?" question goes away on a click elsewhere or on Escape — and that Escape is the question's, not the stop button's.
  useEffect(() => {
    if (!confirmRegen) return
    const away = (e: MouseEvent) => {
      if (!regenBox.current?.contains(e.target as Node)) setConfirmRegen(false)
    }
    const esc = (e: KeyboardEvent) => {
      // A dialog or menu opened over the chat owns this Escape; only when nothing is above does it belong to the question.
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"],[role="menu"]')) return
      e.stopPropagation()
      setConfirmRegen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc, true)
    }
  }, [confirmRegen])
  // R-CTX-06: a suggestion goes to the queue once; while it is on its way a second press is ignored, and a failure is shown.
  const [queuing, setQueuing] = useState<Set<number>>(new Set())
  const queueBubble = (i: number, text: string) => {
    if (queuing.has(i)) return
    setQueuing((s) => new Set(s).add(i))
    window.sinter.session
      .queueBubble(session.id, message.id, i)
      .then(() => toast({ tone: 'success', title: t('queue.added'), detail: text }))
      .catch(() => toast({ tone: 'warn', title: t('queue.addFailed') }))
      .finally(() =>
        setQueuing((s) => {
          const next = new Set(s)
          next.delete(i)
          return next
        })
      )
  }
  /** Ask this one straight away: it goes into the queue and opens as its own exploration. */
  const askBubble = (i: number, text: string) => {
    if (queuing.has(i)) return
    setQueuing((q) => new Set(q).add(i))
    window.sinter.session
      .queueBubble(session.id, message.id, i)
      .then((item) => useLearning.getState().explore(item.id))
      .catch(() => toast({ tone: 'warn', title: t('queue.addFailed'), detail: text }))
      .finally(() =>
        setQueuing((q) => {
          const next = new Set(q)
          next.delete(i)
          return next
        })
      )
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.text)
      setCopied(true)
      copyTimer.set(() => setCopied(false), 1500)
    } catch {
      toast({ tone: 'warn', title: t('chat.copyFailed') })
    }
  }
  const openCitation = (citation: Citation) =>
    useLearning.getState().show({
      id: sourceTabId(citation.source, citation.chunkId),
      title: sourceTabTitle(citation.source, citation.page),
      data: 'source'
    })

  return (
    <div className="space-y-2.5 animate-view-in" data-testid="assistant-message">
      <div className="flex items-center gap-2 text-meta text-fg-2">
        <Avatar />
        <span className="font-medium text-fg-body">Sinter{message.model ? ` · ${message.model}` : ''}</span>
        {message.cacheHit !== undefined && (
          <span className="font-mono-num text-2xs text-fg-2">{t('chat.cacheHit', { percent: Math.round(message.cacheHit * 100) })}</span>
        )}
      </div>
      {message.text && (
        <div className="text-body leading-[1.65] text-fg select-text" data-source="session">
          <RichText text={message.text} citations={message.citations} onCitation={openCitation} />
        </div>
      )}
      {message.text && (
        <div className="flex items-center gap-1">
          <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void copy()} data-testid="copy-message">
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copied ? t('chat.copied') : t('chat.copy')}
          </button>
          {!message.error && (
            <button
              type="button"
              className="l-btn l-btn-subtle h-6 px-2 text-meta"
              onClick={() => useClaimDraft.getState().open({ origin: 'reply', text: message.text.slice(0, 8000) })}
            >
              <Scale className="w-3 h-3" />
              {t('claims.draft.action')}
            </button>
          )}
          {!message.error && isLast && (
            <div ref={regenBox} className="flex flex-wrap items-center gap-1">
            {confirmRegen && <><span role="alert" className="text-danger">{t('confirmRegenerate')}</span>
              <button type="button" className="l-btn l-btn-sm" onClick={() => setConfirmRegen(false)}>{t('desk.cancel')}</button></>}
            <button
              type="button"
              className="l-btn l-btn-subtle h-6 px-2 text-meta"
              disabled={session.busy || regenerating}
              onClick={() => {
                if (regenerating) return
                if (!confirmRegen) return setConfirmRegen(true)
                setConfirmRegen(false)
                setRegenerating(true)
                void window.sinter.session
                  .rewind(session.id, message.id)
                  .catch(() => toast({ tone: 'warn', title: t('chat.regenerateFailed') }))
                  .finally(() => setRegenerating(false))
              }}
            >
              <RotateCw className="w-3 h-3" />
              {t(confirmRegen ? 'chat.regenerateConfirm' : 'chat.regenerate')}
            </button></div>
          )}
        </div>
      )}
      {message.error && (
        <div className="p-2.5 rounded-lg border border-danger/30 bg-danger/5 flex items-start gap-2" role="alert">
          <CircleAlert className="w-4 h-4 text-danger shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-ui font-medium text-danger">
              {message.error.kind === 'cancelled' ? t('chat.stopped') : t('chat.interrupted')}
            </div>
            <div className="mt-0.5 text-dense text-fg-2 leading-snug">
              {taskProblemText(t, message.error)} {message.text ? t('chat.partialKept') : ''}
            </div>
            {isLast && (
              <button
                type="button"
                className="mt-2 l-btn l-btn-subtle h-6 px-2 text-meta"
                onClick={() => void retry(session.id)}
                disabled={session.busy}
              >
                <RotateCw className="w-3 h-3" />
                {t('chat.retry')}
              </button>
            )}
          </div>
        </div>
      )}
      {message.bubbles && message.bubbles.length > 0 && (
        <div className="pt-1.5">
          <div className="text-xs text-fg-2 mb-1.5 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-accent-fg" />
            {t('chat.bubblesHint')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {message.bubbles.map((b, i) => {
              const added = message.queued?.includes(i)
              return (
                <span
                  key={i}
                  className={`inline-flex items-stretch rounded-full text-dense border overflow-hidden transition-colors ${
                    added ? 'bg-mastered/8 border-mastered/35 text-fg-body' : 'bg-ink/[0.03] border-line-subtle text-fg-body hover:border-accent/55'
                  }`}
                >
                  <button
                    type="button"
                    disabled={queuing.has(i)}
                    aria-busy={queuing.has(i)}
                    title={t('chat.bubbleExploreTip')}
                    onClick={() => askBubble(i, b)}
                    className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 text-left hover:bg-accent/10"
                  >
                    {added ? <Check className="w-3 h-3 shrink-0" /> : <MessageSquareQuote className="w-3 h-3 shrink-0 text-accent-fg" />}
                    <span>{b}</span>
                  </button>
                  {!added && (
                    <button
                      type="button"
                      disabled={queuing.has(i)}
                      className="px-2 border-l border-line-subtle text-fg-3 hover:text-fg hover:bg-accent/10"
                      title={t('chat.bubbleQueueTip')}
                      aria-label={`${t('chat.bubbleQueueTip')}: ${b}`}
                      onClick={() => queueBubble(i, b)}
                    >
                      <PlusCircle className="w-3 h-3" />
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/** A message of the learner's: copy it, or edit it and send it again from there (the answers after it are dropped). */
function UserMessage({ session, message }: { session: SessionView; message: ChatMessage }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(message.text)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useTimer()
  // A resend that failed brings the editor back with a note instead of taking the focus from wherever the person went.
  const [failed, setFailed] = useState(false)
  // Messages after this one are dropped by a resend: with any, the person confirms first.
  const later = session.messages.length - session.messages.findIndex((m) => m.id === message.id) - 1
  const [confirming, setConfirming] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const closeEdit = () => {
    setConfirming(false)
    setEditing(false)
    // The editor was where the focus was; the button that opened it takes it back.
    requestAnimationFrame(() => editButton.current?.focus())
  }
  const resend = async (confirmed = false) => {
    const next = text.trim()
    if (!next || busy || session.busy) return
    if (later > 0 && !confirmed) return setConfirming(true)
    setBusy(true)
    setFailed(false)
    // The editor closes as soon as the new reply starts; a failure brings it back with what was typed.
    setEditing(false)
    setConfirming(false)
    try {
      await window.sinter.session.rewind(session.id, message.id, next)
    } catch {
      setFailed(true)
      setEditing(true)
      toast({ tone: 'warn', title: t('chat.resendFailed') })
    } finally {
      setBusy(false)
    }
  }
  if (editing)
    return (
      <div className="flex justify-end animate-view-in">
        <div className="w-[85%] space-y-1.5" data-message-edit>
          <textarea
            autoFocus={!failed}
            rows={3}
            aria-label={t('chat.editMessage')}
            className="l-input !mt-0 resize-y"
            value={text}
            onChange={(e) => (setConfirming(false), setText(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                closeEdit()
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void resend(confirming)
              }
            }}
          />
          {failed && !confirming && (
            <p className="m-0 text-xs text-danger" role="alert">
              {t('chat.resendFailed')}
            </p>
          )}
          {confirming ? (
            <p className="m-0 text-xs text-danger" role="alert" data-testid="resend-confirm">
              {t('chat.resendDrops', { count: later })}
            </p>
          ) : (
            <p className="m-0 text-xs text-fg-3">{t('chat.editHint')}</p>
          )}
          <div className="flex justify-end gap-1.5">
            <button type="button" className="l-btn l-btn-subtle px-2" onClick={closeEdit}>
              {t('desk.cancel')}
            </button>
            <button type="button" className="l-btn l-btn-primary px-2" disabled={!text.trim() || busy || session.busy} onClick={() => void resend(confirming)}>
              {confirming ? t('chat.resendConfirm') : t('chat.resend')}
            </button>
          </div>
        </div>
      </div>
    )
  return (
    <div className="flex flex-col items-end gap-1 reveal-host animate-view-in">
      <div
        data-source="session"
        className="max-w-[85%] px-4 py-2.5 rounded-2xl rounded-tr-md text-body leading-relaxed select-text whitespace-pre-wrap break-words border border-accent/30 bg-accent/15 text-fg shadow-[var(--shadow-soft)]"
      >
        {message.text}
      </div>
      <div className="flex gap-1 reveal">
        <button
          type="button"
          className="l-btn l-btn-subtle h-6 px-2 text-meta"
          onClick={() =>
            void navigator.clipboard.writeText(message.text).then(
              () => (setCopied(true), copyTimer.set(() => setCopied(false), 1500)),
              () => toast({ tone: 'warn', title: t('chat.copyFailed') })
            )
          }
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? t('chat.copied') : t('chat.copy')}
        </button>
        <button ref={editButton} type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" disabled={session.busy} onClick={() => (setConfirming(false), setFailed(false), setText(message.text), setEditing(true))}>
          <Pencil className="w-3 h-3" />
          {t('chat.editResend')}
        </button>
      </div>
    </div>
  )
}

/** R-CTX-10: how much of the sources this session was given, and which — each one opens at the passage that was used. */
function RoutedSources({ session }: { session: SessionView }) {
  const { t } = useTranslation()
  const routed = session.context.routed
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const manual = routed.filter((r) => r.manual).map((r) => ({ source: r.source, chunkId: r.chunkId }))
  const used = routed.reduce((n, r) => n + r.chars, 0)
  // R-CTX-11: attach, detach, or route again; the next reply reads what the list shows.
  const apply = async (picks: { source: string; chunkId: string }[], reroute = false) => {
    setBusy(true)
    try {
      await window.sinter.session.setSources(session.id, picks, reroute)
    } catch (e) {
      toast({ tone: 'warn', title: t('chat.sourcesFailed'), detail: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    } finally {
      setBusy(false)
    }
  }
  const box = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const chip = useRef<HTMLButtonElement>(null)
  // The list opens with the focus on its first item, and closing it by key or by jumping to a source gives the focus back to the chip.
  const closeToChip = () => {
    setOpen(false)
    requestAnimationFrame(() => chip.current?.focus())
  }
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }, [open])
  // The list is nudged back inside the window when the chip sits near an edge.
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    const place = () => {
      el.style.marginLeft = ''
      const r = el.getBoundingClientRect()
      const dx = r.right > window.innerWidth - 8 ? window.innerWidth - 8 - r.right : r.left < 8 ? 8 - r.left : 0
      if (dx) el.style.marginLeft = `${dx}px`
    }
    place()
    window.addEventListener('resize', place)
    // Dragging the pane edge moves the chip without a window resize.
    const parent = box.current?.parentElement
    const watch = parent && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : undefined
    if (parent) watch?.observe(parent)
    return () => {
      window.removeEventListener('resize', place)
      watch?.disconnect()
    }
  }, [open, routed.length])
  useEffect(() => {
    // While the picker dialog is open, Escape and clicks belong to it, not to this list behind it.
    if (!open || picking) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') {
          e.stopPropagation()
          closeToChip()
        }
      } else if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open, picking])
  return (
    <span ref={box} className="relative">
      <button
        ref={chip}
        type="button"
        aria-expanded={open}
        className="px-1.5 py-0.5 rounded bg-accent/15 border border-accent/30 text-accent-soft text-xs"
        onClick={() => setOpen((o) => !o)}
        data-testid="routed-chip"
      >
        {routed.length ? t('chat.routed', { count: routed.length }) : t('chat.routedNone')}
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label={t('chat.routedTitle')} aria-busy={busy} className="absolute left-0 top-7 z-30 w-[320px] max-w-[80vw] p-2 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]" data-testid="routed-list">
          <div className="px-1 pb-1 text-xs text-fg-3">{t('chat.routedTitle')}</div>
          {routed.length === 0 && <p className="px-1.5 py-1 text-fg-3 text-dense">{t('chat.routedNone')}</p>}
          <div className="max-h-[50vh] overflow-y-auto">
          {routed.map((r) => (
            <div key={r.anchor} className="flex items-start gap-1">
            <button
              type="button"
              className="block min-w-0 flex-1 text-left px-1.5 py-1 rounded hover:bg-hover"
              onClick={() => {
                useLearning.getState().show({ id: sourceTabId(r.source, r.chunkId), title: sourceTabTitle(r.source, r.page), data: 'source' })
                closeToChip()
              }}
            >
              <div className="truncate text-dense text-fg">{r.title}</div>
              <div className="truncate font-mono-num text-xs text-fg-3">
                {r.source}
                {r.page ? ` · p.${r.page}` : ''}
              </div>
            </button>
            {r.manual && (
              <button type="button" disabled={busy} className="px-1.5 py-1 text-fg-3 hover:text-fg" aria-label={`${t('chat.removePassage')} · ${r.title}`} onClick={() => void apply(manual.filter((m) => !(m.source === r.source && m.chunkId === r.chunkId)))}>
                <X className="w-3 h-3" />
              </button>
            )}
            </div>
          ))}
          </div>
          <div className="mt-1 px-1.5 text-xs text-fg-3" data-testid="source-budget">
            {t('chat.sourceBudget', { used, max: SOURCE_BUDGET_CHARS })}
          </div>
          <div className="mt-1 flex gap-1.5 px-1">
            <button type="button" className="l-btn l-btn-sm" disabled={busy} onClick={() => setPicking(true)}>
              + {t('chat.addPassage')}
            </button>
            <button type="button" className="l-btn l-btn-subtle l-btn-sm" disabled={busy} onClick={() => void apply(manual, true)}>
              {t('chat.rerouteSources')}
            </button>
          </div>
        </div>
      )}
      {picking && (
        <SourcePicker
          attached={manual}
          onClose={() => setPicking(false)}
          onApply={(picks) => {
            setPicking(false)
            void apply(picks)
          }}
        />
      )}
    </span>
  )
}

/** What the browser returned for "read this page": `{ url, title, text }` as JSON; an older plain `url\ntext` string still reads. */
/** The reason the browser gave for not reading the page, if it gave one. */
function readFailure(raw: string): 'empty' | 'changed' | 'tooLarge' | 'timeout' | 'failed' | null {
  try {
    const parsed = JSON.parse(raw) as { error?: unknown }
    const reason = parsed && typeof parsed === 'object' ? parsed.error : undefined
    return reason === 'empty' || reason === 'changed' || reason === 'tooLarge' || reason === 'timeout' || reason === 'failed' ? reason : null
  } catch {
    return null
  }
}

export function parseRead(raw: string, fallbackUrl: string): { url: string; title: string; text: string; total?: number } {
  try {
    const parsed = JSON.parse(raw) as { url?: unknown; title?: unknown; text?: unknown; total?: unknown }
    if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') return { url: typeof parsed.url === 'string' ? parsed.url : fallbackUrl, title: typeof parsed.title === 'string' ? parsed.title : '', text: parsed.text, ...(typeof parsed.total === 'number' ? { total: parsed.total } : {}) }
  } catch {
    // Not JSON: the plain form below.
  }
  const line = raw.split('\n', 1)[0]!
  return /^https?:\/\//.test(line) ? { url: line, title: '', text: raw.slice(line.length + 1) } : { url: fallbackUrl, title: '', text: raw }
}

export function ChatView({ session }: { session: SessionView }) {
  const { t } = useTranslation()
  const streaming = useLearning((s) => s.streams[session.id])
  const send = useLearning((s) => s.send)
  const input = useLearning((s) => s.drafts[session.id] ?? '')
  const setInput = (text: string) => useLearning.setState((s) => ({ drafts: { ...s.drafts, [session.id]: text } }))
  const scrollRef = useRef<HTMLDivElement>(null)
  useFindHighlight(scrollRef, true, [session.messages.length], session.id)
  const composer = useRef<HTMLTextAreaElement>(null)
  // R-CTX-10: follow the newest text only while the reader is at the bottom.
  const [following, setFollowing] = useState(true)
  const page = usePage()
  // The page linked for the next message: what is sent (its address and text), and what the chip says about it.
  const [attached, setAttached] = useState<{ body: string; title: string; count: number; total?: number } | null>(null)
  const attachment = attached?.body ?? ''
  const root = useWorkspace((s) => s.view?.root)
  const [reading, setReading] = useState(false)
  async function link() {
    if (attachment) return setAttached(null)
    if (!root || !page.id || reading) return
    setReading(true)
    try {
      const raw = await window.sinter.browser({ root, id: page.id, op: 'read' }).catch(() => '')
      if (!raw) return toast({ tone: 'warn', title: t('desk.unreadable') })
      const failure = readFailure(raw)
      if (failure) return toast({ tone: 'warn', title: t('desk.unreadable'), detail: t(`desk.unreadable_${failure}`) })
      const read = parseRead(raw, page.url)
      setAttached({ body: `${read.url}\n${read.text}`, title: read.title || read.text.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean)?.slice(0, 60) || read.url, count: read.text.length, ...(read.total ? { total: read.total } : {}) })
    } finally {
      setReading(false)
    }
  }
  // A page that is loading, or that failed to load, has nothing to read yet.
  const pageNotReady = page.state === 'loading' || page.state === 'failed' || page.state === 'blocked'
  const isSlash = /^\/q(\s|$)/i.test(input.trimStart())
  const isClaim = /^\/claim(\s|$)/i.test(input.trimStart())
  // /q and /claim never go to the model, so they may be sent while a reply is still streaming.
  const local = isSlash || /^\/claim(\s|$)/i.test(input.trimStart())
  const attachmentTitle = attached ? t(attached.total ? 'chat.attachmentCut' : 'chat.attachmentTitle', { title: attached.title, count: attached.count, total: attached.total }) : page.url
  const live = streaming?.sessionId === session.id ? streaming : null
  // The model that wrote the latest reply names the one being written now.
  const model = [...session.messages].reverse().find((m) => m.role === 'assistant' && m.model)?.model

  useEffect(() => {
    if (following) scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight })
  }, [session.messages.length, live?.text, session.busy, following])
  // The box grows with its text, up to its maximum height.
  useEffect(() => {
    const el = composer.current
    if (!el) return
    el.style.height = 'auto'
    // A box in a hidden tab measures 0; leave it at its natural one-row height instead of collapsing it.
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`
  }, [input])

  const submit = async () => {
    const text = input.trim()
    if (!text || (session.busy && !local)) return
    // A bare `/q` has nothing to queue: it says so and waits for the question instead of quietly emptying the box.
    if (/^\/q$/i.test(text)) {
      setInput('/q ')
      composer.current?.focus()
      return toast({ tone: 'warn', title: t('chat.qNeedsText') })
    }
    const command = /^\/claim(?:\s+([\s\S]*))?$/i.exec(text)
    if (command) {
      // R-CLM-05: `/claim <text>` drafts from the text; `/claim` alone drafts from the latest answer.
      const source = command[1]?.trim() || [...session.messages].reverse().find((m) => m.role === 'assistant')?.text.trim() || ''
      if (!source) return toast({ tone: 'warn', title: t('claims.draft.nothing') })
      setInput('')
      return useClaimDraft.getState().open({ origin: 'command', text: source.slice(0, 8000) })
    }
    setInput('')
    // The page chip goes with the text at once; a failed send puts both back.
    const chip = attached
    if (!isSlash) setAttached(null)
    setFollowing(true)
    try {
      const queued = await send(session.id, text, isSlash ? undefined : attachment)
      if (queued) toast({ tone: 'success', title: t('queue.added'), detail: queued.question })
    } catch {
      // R-CTX-10: a message that could not be sent is not lost; it goes back into the box unless something new was typed.
      if (!(useLearning.getState().drafts[session.id] ?? '').trim()) setInput(text)
      if (!isSlash) setAttached((now) => now ?? chip)
      toast({ tone: 'warn', title: t('chat.sendFailed'), detail: text.slice(0, 80) })
    }
  }

  /** What the selection bar offers over any text of the conversation. */
  const barActions: BarAction[] = [
    {
      key: 'follow',
      label: t('chat.followUp'),
      icon: MessageSquareQuote,
      run: (text) => {
        const quote = text.split('\n').map((l) => `> ${l}`).join('\n')
        const current = useLearning.getState().drafts[session.id] ?? ''
        const cut = quote.length > 1200
        if (cut) toast({ tone: 'accent', title: t('chat.quoteTruncated') })
        setInput(`${current ? current + '\n\n' : ''}${quote.slice(0, 1200)}${cut ? '…' : ''}\n\n`)
        composer.current?.focus()
      }
    },
    {
      key: 'queue',
      label: t('chat.queueSelection'),
      icon: CornerDownRight,
      shortcut: { key: 'j', label: modLabel('J') },
      run: async (text) => {
        try {
          const item = await window.sinter.session.queueSelection(session.id, text)
          if (item) toast({ tone: 'success', title: t('queue.added'), detail: item.question })
        } catch {
          toast({ tone: 'warn', title: t('chat.queueFailed') })
          return false
        }
      }
    },
    { key: 'claim', label: t('claims.draft.action'), icon: Scale, run: (text) => useClaimDraft.getState().open({ origin: 'selection', text: text.slice(0, 8000) }) },
    {
      key: 'copy',
      label: t('chat.copy'),
      icon: Copy,
      run: async (text) => {
        try {
          await navigator.clipboard.writeText(text)
        } catch {
          toast({ tone: 'warn', title: t('chat.copyFailed') })
          return false
        }
      }
    }
  ]
  // `/` opens a short list of the commands; ↑ ↓ choose, Tab or Enter fills one in.
  const [slashAt, setSlashAt] = useState(0)
  // Esc closes the command list for the text that opened it; any other text lets it come back.
  const [slashOff, setSlashOff] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const stop = () => {
    if (stopping) return
    setStopping(true)
    void Promise.resolve(window.sinter.session.cancel(session.id))
      .catch(() => toast({ tone: 'warn', title: t('chat.stopFailed') }))
      .finally(() => setStopping(false))
  }
  const slashListId = useId()
  const typed = input.trimStart()
  const slashMatches = slashOff !== input && /^\/[a-z]*$/i.test(typed) ? SLASH.filter((c) => c.name.startsWith(typed.toLowerCase())) : []
  const ctx = session.context
  const [parentOpen, setParentOpen] = useState(false)
  return (
    <div
      className="h-full flex flex-col bg-canvas"
      data-testid="chat-view"
      onKeyDown={(e) => {
        // Esc anywhere in a conversation stops a reply that is being written, unless something closer already took the key (a menu, an editor).
        if (e.key !== 'Escape' || e.defaultPrevented || !session.busy || e.nativeEvent.isComposing) return
        if ((e.target as HTMLElement).closest('[data-message-edit], [role=dialog], [role=menu], [role=listbox]')) return
        stop()
      }}
    >
      <div className="px-3.5 py-2 border-b border-line-subtle flex flex-wrap items-center gap-1.5 text-meta shrink-0 bg-ink/[0.015]">
        <span className="text-fg-2 mr-0.5">{t('chat.isolatedContext')}</span>
        <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-body text-xs" title={t('chat.overviewTip')}>
          {t('chat.overview')}
        </span>
        {ctx.parentSummary !== 'none' && (
          <button type="button" className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-2 hover:text-fg truncate max-w-[180px]" title={t('chat.parentOpenTip')} onClick={() => setParentOpen(true)}>
            {t('chat.parent', { preview: ctx.parentPreview.slice(0, 14) })}
          </button>
        )}
        <RoutedSources session={session} />
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6"
        onScroll={(e) => {
          const el = e.currentTarget
          setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 48)
        }}
      >
        <div className="text-dense text-fg-2 leading-relaxed">
          <span className="font-medium text-fg-2">{t('chat.question')}</span> {session.title}
        </div>
        {session.messages.map((m) =>
          m.role === 'user' ? (
            <UserMessage key={m.id} session={session} message={m} />
          ) : (
            <AssistantMessage key={m.id} session={session} message={m} />
          )
        )}
        {session.busy && (
          <div className="space-y-2.5" data-testid="streaming">
            <div className="flex items-center gap-2 text-meta text-fg-2">
              <Avatar />
              <span className="font-medium text-fg-body">Sinter{model ? ` · ${model}` : ''}</span>
              {!live?.text && <TypingDots />}
            </div>
            {live?.text && (
              <div className="text-body leading-[1.65] text-fg select-text" data-source="session">
                <RichText text={live.text} />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="relative p-3 border-t border-line-subtle shrink-0 bg-sidebar">
        {!following && !slashMatches.length && (
          <button
            type="button"
            className="absolute -top-9 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full border border-line-accent bg-elevated text-meta text-fg shadow-[var(--shadow-soft)] hover:text-accent-soft"
            onClick={() => setFollowing(true)}
          >
            {t('chat.jumpToLatest')}
          </button>
        )}
        {slashMatches.length > 0 && (
          <ul id={slashListId} role="listbox" aria-label={t('chat.slashList')} className="absolute bottom-full left-3 mb-1 z-20 min-w-56 m-0 p-1 list-none rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]">
            {slashMatches.map((c, i) => (
              <li key={c.name} id={`${slashListId}-${i}`} onMouseEnter={() => setSlashAt(i)} role="option" aria-selected={i === Math.min(slashAt, slashMatches.length - 1)}>
                <button
                  type="button"
                  className="l-row w-full text-left aria-selected:bg-[var(--bg-selected)]"
                  aria-selected={i === Math.min(slashAt, slashMatches.length - 1)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => (setInput(c.name + ' '), composer.current?.focus())}
                >
                  <span className="font-mono-num text-accent-soft">{c.name}</span>
                  <span className="text-meta text-fg-2 truncate">{t(c.key)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="rounded-[13px] border border-line bg-canvas p-2.5 shadow-[var(--shadow-soft)] focus-within:border-line-accent">
          {attachment && (
            <div className="mb-2 flex items-center gap-2 px-2 py-1 rounded-lg border border-line-subtle bg-ink/[0.03] text-meta" data-testid="attachment-chip">
              <span className="truncate text-fg-body" title={attachmentTitle}>
                {attachmentTitle}
              </span>
              <span className="shrink-0 px-1.5 rounded bg-accent/15 text-accent-soft text-2xs">{t('desk.once')}</span>
              <button type="button" className="ml-auto text-fg-3 hover:text-fg" aria-label={t('desk.removeAttachment')} onClick={() => setAttached(null)}>
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            {page.url && !attachment && (
              <button className="l-btn text-meta text-accent-soft" aria-pressed={false} aria-busy={reading} disabled={reading || pageNotReady} title={pageNotReady ? t('desk.linkNotReady') : attachmentTitle} onClick={() => void link()}>
                {t(reading ? 'desk.linking' : 'desk.link')}
              </button>
            )}
            {isSlash && (
              <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-accent/25 text-accent-soft shrink-0">{t('chat.slashPill')}</span>
            )}
            {isClaim && (
              <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-accent/25 text-accent-soft shrink-0">{t('chat.claimPill')}</span>
            )}
            <textarea
              ref={composer}
              rows={1}
              aria-label={t('chat.placeholder')}
              role="combobox"
              aria-expanded={slashMatches.length > 0}
              aria-controls={slashMatches.length > 0 ? slashListId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={slashMatches.length > 0 ? `${slashListId}-${Math.min(slashAt, slashMatches.length - 1)}` : undefined}
              value={input}
              onChange={(e) => (setInput(e.target.value), setSlashOff(null), setSlashAt(0))}
              onKeyDown={(e) => {
                if (slashMatches.length && !e.nativeEvent.isComposing) {
                  const at = Math.min(slashAt, slashMatches.length - 1)
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    return setSlashAt((at + (e.key === 'ArrowDown' ? 1 : slashMatches.length - 1)) % slashMatches.length)
                  }
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    return setSlashOff(input)
                  }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && typed !== slashMatches[at]!.name)) {
                    e.preventDefault()
                    return setInput(slashMatches[at]!.name + ' ')
                  }
                }
                // Esc stops a reply that is still being written.
                if (e.key === 'Escape' && session.busy && !e.nativeEvent.isComposing) {
                  e.stopPropagation()
                  return stop()
                }
                // Enter sends, Shift+Enter breaks the line; a key that is only confirming an input-method composition does neither.
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void submit()
                }
              }}
              className="flex-1 resize-none bg-transparent text-body text-fg placeholder:text-fg-2 outline-none leading-[1.5] max-h-[200px]"
              placeholder={t('chat.placeholder')}
            />
            {session.busy && (
              <button type="button" aria-label={t('chat.stop')} title={`${t('chat.stop')} (Esc)`} className="l-btn l-btn-primary h-7 px-2.5" disabled={stopping} onClick={stop}>
                <Square className="w-3 h-3 fill-current" />
              </button>
            )}
            {(!session.busy || local) && (
              <button type="button" aria-label={t('chat.send')} className="l-btn l-btn-primary h-7 px-2.5" onClick={() => void submit()} disabled={!input.trim()}>
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      <SelectionBar scrollRef={scrollRef} region='[data-source="session"]' actions={barActions} />
      {parentOpen && (
        <Modal title={t('chat.parentTitle')} width="w-[520px]" onClose={() => setParentOpen(false)}>
          <p className="m-0 whitespace-pre-wrap text-fg-body select-text max-h-[50vh] overflow-y-auto" data-testid="parent-summary">
            {ctx.parentFull ?? ctx.parentPreview}
          </p>
          {session.parentSessionId && (
            <div className="flex justify-end mt-3">
              <button
                type="button"
                className="l-btn l-btn-primary px-3"
                onClick={() => {
                  setParentOpen(false)
                  void useLearning.getState().openSession(session.parentSessionId!)
                }}
              >
                {t('chat.parentOpen')}
              </button>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

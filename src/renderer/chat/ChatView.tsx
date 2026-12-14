import { isMod, modLabel } from '../../shared/shortcuts'
import { usePage } from '../browser/BrowserTab'
import { useWorkspace } from '../store/workspace'
import { ArrowUp, Check, CircleAlert, Copy, CornerDownRight, PlusCircle, RotateCw, Scale, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SOURCE_BUDGET_CHARS, type ChatMessage, type Citation, type SessionView } from '../../shared/workspace'
import { SourcePicker } from './SourcePicker'
import { useFindHighlight } from '../ui/highlight'
import { useClaimDraft } from '../claims/draft'
import { sourceTabId, sourceTabTitle } from '../source/tab'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { taskProblemText } from '../workspace/problems'
import { RichText } from './RichText'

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
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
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
                <button
                  key={i}
                  type="button"
                  disabled={added || queuing.has(i)}
                  aria-busy={queuing.has(i)}
                  onClick={() => queueBubble(i, b)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-dense border text-left transition-colors ${
                    added
                      ? 'bg-mastered/8 border-mastered/35 text-fg-body'
                      : 'bg-ink/[0.03] border-line-subtle text-fg-body hover:border-accent/55 hover:bg-accent/10'
                  }`}
                >
                  {added ? <Check className="w-3 h-3 shrink-0" /> : <PlusCircle className="w-3 h-3 shrink-0 text-accent-fg" />}
                  <span>{b}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/** Floating "Queue selection ⌘J" pill over selected chat text (R-Q-01). */
function SelectionPill({ sessionId, scrollRef }: { sessionId: string; scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation()
  const [pos, setPos] = useState<{ x: number; y: number; text: string; below: boolean } | null>(null)

  const queue = async (text: string) => {
    try {
      const item = await window.sinter.session.queueSelection(sessionId, text)
      // The selection is only cleared once the question really is in the queue; a failure leaves it to try again.
      window.getSelection()?.removeAllRanges()
      setPos(null)
      if (item) toast({ tone: 'success', title: t('queue.added'), detail: item.question })
    } catch {
      toast({ tone: 'warn', title: t('chat.queueFailed') })
    }
  }

  // The listeners are attached once. They reach the current `queue` through a ref, so a re-render never unbinds and rebinds them.
  const queueRef = useRef(queue)
  useEffect(() => {
    queueRef.current = queue
  })
  useEffect(() => {
    const selectedText = () => {
      const sel = window.getSelection()
      const text = sel?.toString().trim() ?? ''
      if (!sel || !text || !sel.anchorNode || !scrollRef.current?.contains(sel.anchorNode)) return null
      const el = sel.anchorNode.nodeType === Node.ELEMENT_NODE ? (sel.anchorNode as Element) : sel.anchorNode.parentElement
      return el?.closest('[data-source="session"]') ? { sel, text } : null
    }
    const onUp = () => {
      const hit = selectedText()
      if (!hit) return setPos(null)
      const rect = hit.sel.getRangeAt(0).getBoundingClientRect()
      // Kept inside the window: centred on the selection but never past either edge, and below it when there is no room above.
      const x = Math.min(Math.max(rect.left + rect.width / 2, 130), Math.max(130, window.innerWidth - 130))
      const below = rect.top < 72
      setPos({ x, y: below ? rect.bottom : rect.top, text: hit.text, below })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setPos(null)
      if (!isMod(e) || e.key.toLowerCase() !== 'j') return
      const hit = selectedText()
      if (!hit) return
      e.preventDefault()
      void queueRef.current(hit.text)
    }
    // Scrolling moves the text away from the pill, so the pill goes away with it.
    const onScroll = () => setPos(null)
    const scroller = scrollRef.current
    // A selection made with the keyboard (Shift+arrows) gets the pill too, a moment after the last key.
    let pending: ReturnType<typeof setTimeout> | undefined
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.shiftKey && !/^(Arrow|Home|End|Page)/.test(e.key)) return
      clearTimeout(pending)
      pending = setTimeout(onUp, 150)
    }
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(pending)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey)
      scroller?.removeEventListener('scroll', onScroll)
    }
  }, [scrollRef])

  if (!pos) return null
  return (
    <div
      className={`fixed z-50 -translate-x-1/2 ${pos.below ? '' : '-translate-y-full'} px-2.5 py-1.5 rounded-xl soft-modal border border-line-accent animate-modal`}
      style={{ left: pos.x, top: pos.below ? pos.y + 6 : pos.y - 6 }}
    >
      <button
        type="button"
        className="flex items-center gap-1.5 text-dense font-medium text-fg hover:text-accent-soft"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void queue(pos.text)}
      >
        <CornerDownRight className="w-3 h-3 text-accent-fg" />
        {t('chat.queueSelection')}
        <span className="kbd">{modLabel('J')}</span>
      </button>
      <button
        type="button"
        className="mt-1 flex items-center gap-1.5 text-dense font-medium text-fg hover:text-accent-soft"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          window.getSelection()?.removeAllRanges()
          setPos(null)
          useClaimDraft.getState().open({ origin: 'selection', text: pos.text.slice(0, 8000) })
        }}
      >
        <Scale className="w-3 h-3 text-accent-fg" />
        {t('claims.draft.action')}
      </button>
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
  useEffect(() => {
    // While the picker dialog is open, Escape and clicks belong to it, not to this list behind it.
    if (!open || picking) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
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
        type="button"
        aria-expanded={open}
        className="px-1.5 py-0.5 rounded bg-accent/15 border border-accent/30 text-accent-soft text-xs"
        onClick={() => setOpen((o) => !o)}
        data-testid="routed-chip"
      >
        {routed.length ? t('chat.routed', { count: routed.length }) : t('chat.routedNone')}
      </button>
      {open && (
        <div role="dialog" aria-label={t('chat.routedTitle')} className="absolute left-0 top-7 z-30 w-[320px] max-w-[80vw] p-2 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]" data-testid="routed-list">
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
                setOpen(false)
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
                ✕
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
  const [attachment, attach] = useState('')
  const root = useWorkspace((s) => s.view?.root)
  const [reading, setReading] = useState(false)
  async function link() {
    if (attachment) return attach('')
    if (!root || !page.id || reading) return
    setReading(true)
    try {
      const text = await window.sinter.browser({ root, id: page.id, op: 'read' }).catch(() => '')
      if (!text) return toast({ tone: 'warn', title: t('desk.unreadable') })
      attach(text)
    } finally {
      setReading(false)
    }
  }
  const isSlash = /^\/q(\s|$)/i.test(input.trimStart())
  // /q and /claim never go to the model, so they may be sent while a reply is still streaming.
  const local = isSlash || /^\/claim(\s|$)/i.test(input.trimStart())
  const attachmentTitle = attachment ? t('chat.attachmentTitle', { title: attachment.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean)?.slice(0, 60) || page.url, count: attachment.length }) : page.url
  const live = streaming?.sessionId === session.id ? streaming : null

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
    const command = /^\/claim(?:\s+([\s\S]*))?$/i.exec(text)
    if (command) {
      // R-CLM-05: `/claim <text>` drafts from the text; `/claim` alone drafts from the latest answer.
      const source = command[1]?.trim() || [...session.messages].reverse().find((m) => m.role === 'assistant')?.text.trim() || ''
      if (!source) return toast({ tone: 'warn', title: t('claims.draft.nothing') })
      setInput('')
      return useClaimDraft.getState().open({ origin: 'command', text: source.slice(0, 8000) })
    }
    setInput('')
    setFollowing(true)
    try {
      const queued = await send(session.id, text, isSlash ? undefined : attachment)
      if (!isSlash) attach('')
      if (queued) toast({ tone: 'success', title: t('queue.added'), detail: queued.question })
    } catch {
      // R-CTX-10: a message that could not be sent is not lost; it goes back into the box unless something new was typed.
      if (!useLearning.getState().drafts[session.id]) setInput(text)
      toast({ tone: 'warn', title: t('chat.sendFailed'), detail: text.slice(0, 80) })
    }
  }

  const ctx = session.context
  return (
    <div className="h-full flex flex-col bg-canvas" data-testid="chat-view">
      <div className="px-3.5 py-2 border-b border-line-subtle flex flex-wrap items-center gap-1.5 text-meta shrink-0 bg-ink/[0.015]">
        <span className="text-fg-2 mr-0.5">{t('chat.isolatedContext')}</span>
        <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-body font-mono-num text-xs">INDEX.md</span>
        {ctx.parentSummary !== 'none' && (
          <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-2 truncate max-w-[180px]" title={ctx.parentPreview}>
            {t('chat.parent', { preview: ctx.parentPreview.slice(0, 14) })}
          </span>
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
            <div key={m.id} className="flex justify-end animate-view-in">
              <div
                data-source="session"
                className="max-w-[85%] px-4 py-2.5 rounded-2xl rounded-tr-md text-body leading-relaxed select-text whitespace-pre-wrap break-words border border-accent/30 bg-accent/15 text-fg shadow-[var(--shadow-soft)]"
              >
                {m.text}
              </div>
            </div>
          ) : (
            <AssistantMessage key={m.id} session={session} message={m} />
          )
        )}
        {session.busy && (
          <div className="space-y-2.5" data-testid="streaming">
            <div className="flex items-center gap-2 text-meta text-fg-2">
              <Avatar />
              {!live?.text && <TypingDots />}
            </div>
            {live?.text && (
              <div className="text-body leading-[1.65] text-fg">
                <RichText text={live.text} />
              </div>
            )}
            <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta text-fg-2" onClick={() => void window.sinter.session.cancel(session.id)}>
              {t('chat.stop')}
            </button>
          </div>
        )}
      </div>

      <div className="relative p-3 border-t border-line-subtle shrink-0 bg-sidebar">
        {!following && (
          <button
            type="button"
            className="absolute -top-9 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full border border-line-accent bg-elevated text-meta text-fg shadow-[var(--shadow-soft)] hover:text-accent-soft"
            onClick={() => setFollowing(true)}
          >
            {t('chat.jumpToLatest')}
          </button>
        )}
        <div className="rounded-[13px] border border-line bg-canvas p-2.5 shadow-[var(--shadow-soft)] focus-within:border-line-accent">
          <div className="flex items-center gap-2">
            {(page.url || attachment) && (
              <button
                className="l-btn text-meta text-accent-soft"
                title={attachmentTitle}
                aria-pressed={!!attachment}
                disabled={reading}
                onClick={() => void link()}
              >
                {attachment ? t('desk.once') + ' ×' : t('desk.link')}
              </button>
            )}
            {isSlash && (
              <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-accent/25 text-accent-soft shrink-0">{t('chat.slashPill')}</span>
            )}
            <textarea
              ref={composer}
              rows={1}
              aria-label={t('chat.placeholder')}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends, Shift+Enter breaks the line; a key that is only confirming an input-method composition does neither.
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void submit()
                }
              }}
              className="flex-1 resize-none bg-transparent text-body text-fg placeholder:text-fg-2 outline-none leading-[1.5] max-h-[200px]"
              placeholder={t('chat.placeholder')}
            />
            <button
              type="button"
              aria-label={t('chat.send')}
              className="l-btn l-btn-primary h-7 px-2.5"
              onClick={() => void submit()}
              disabled={!input.trim() || (session.busy && !local)}
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <SelectionPill sessionId={session.id} scrollRef={scrollRef} />
    </div>
  )
}

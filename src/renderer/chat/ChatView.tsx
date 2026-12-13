import { usePage } from '../browser/BrowserTab'
import { useWorkspace } from '../store/workspace'
import { ArrowUp, Check, CircleAlert, CornerDownRight, PlusCircle, RotateCw, Scale, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatMessage, Citation, SessionView } from '../../shared/workspace'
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
        <div className="text-body leading-[1.65] text-fg whitespace-pre-line select-text" data-source="session">
          <RichText text={message.text} citations={message.citations} onCitation={openCitation} />
        </div>
      )}
      {message.text && !message.error && (
        <button
          type="button"
          className="l-btn l-btn-subtle h-6 px-2 text-meta"
          onClick={() => useClaimDraft.getState().open({ origin: 'reply', text: message.text.slice(0, 8000) })}
        >
          <Scale className="w-3 h-3" />
          {t('claims.draft.action')}
        </button>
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
                  disabled={added}
                  onClick={() =>
                    void window.sinter.session
                      .queueBubble(session.id, message.id, i)
                      .then(() => toast({ tone: 'success', title: t('queue.added'), detail: b }))
                  }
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
  const [pos, setPos] = useState<{ x: number; y: number; text: string } | null>(null)

  const queue = async (text: string) => {
    window.getSelection()?.removeAllRanges()
    setPos(null)
    const item = await window.sinter.session.queueSelection(sessionId, text)
    if (item) toast({ tone: 'success', title: t('queue.added'), detail: item.question })
  }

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
      setPos({ x: rect.left + rect.width / 2, y: rect.top, text: hit.text })
    }
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.key.toLowerCase() !== 'j') return
      const hit = selectedText()
      if (!hit) return
      e.preventDefault()
      void queue(hit.text)
    }
    document.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey)
    }
  })

  if (!pos) return null
  return (
    <div
      className="fixed z-50 -translate-x-1/2 -translate-y-full px-2.5 py-1.5 rounded-xl soft-modal border border-line-accent animate-modal"
      style={{ left: pos.x, top: pos.y - 6 }}
    >
      <button
        type="button"
        className="flex items-center gap-1.5 text-dense font-medium text-fg hover:text-accent-soft"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void queue(pos.text)}
      >
        <CornerDownRight className="w-3 h-3 text-accent-fg" />
        {t('chat.queueSelection')}
        <span className="kbd">⌘J</span>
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

export function ChatView({ session }: { session: SessionView }) {
  const { t } = useTranslation()
  const streaming = useLearning((s) => s.streams[session.id])
  const send = useLearning((s) => s.send)
  const input = useLearning((s) => s.drafts[session.id] ?? '')
  const setInput = (text: string) => useLearning.setState((s) => ({ drafts: { ...s.drafts, [session.id]: text } }))
  const scrollRef = useRef<HTMLDivElement>(null)
  const page = usePage()
  const [attachment, attach] = useState('')
  const root = useWorkspace((s) => s.view?.root)
  async function link() {
    if (attachment) return attach('')
    if (!root || !page.id) return
    const text = await window.sinter.browser({ root, id: page.id, op: 'read' }).catch(() => '')
    if (!text) return toast({ tone: 'warn', title: t('desk.unreadable') })
    attach(text)
  }
  const isSlash = /^\/q(\s|$)/i.test(input.trimStart())
  const live = streaming?.sessionId === session.id ? streaming : null

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight })
  }, [session.messages.length, live?.text, session.busy])

  const submit = async () => {
    const text = input.trim()
    if (!text || (session.busy && !isSlash)) return
    const command = /^\/claim(?:\s+([\s\S]*))?$/i.exec(text)
    if (command) {
      // R-CLM-05: `/claim <text>` drafts from the text; `/claim` alone drafts from the latest answer.
      const source = command[1]?.trim() || [...session.messages].reverse().find((m) => m.role === 'assistant')?.text.trim() || ''
      if (!source) return toast({ tone: 'warn', title: t('claims.draft.nothing') })
      setInput('')
      return useClaimDraft.getState().open({ origin: 'command', text: source.slice(0, 8000) })
    }
    setInput('')
    const queued = await send(session.id, text, isSlash ? undefined : attachment)
    if (!isSlash) attach('')
    if (queued) toast({ tone: 'success', title: t('queue.added'), detail: queued.question })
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
        <span
          className="px-1.5 py-0.5 rounded bg-accent/15 border border-accent/30 text-accent-soft font-mono-num text-xs"
          title={ctx.routed.map((r) => `${r.source} › ${r.title}`).join('\n')}
        >
          raw_router ({ctx.routed.length})
        </span>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6">
        <div className="text-dense text-fg-2 leading-relaxed">
          <span className="font-medium text-fg-2">{t('chat.question')}</span> {session.title}
        </div>
        {session.messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end animate-view-in">
              <div
                data-source="session"
                className="max-w-[85%] px-4 py-2.5 rounded-2xl rounded-tr-md text-body leading-relaxed select-text border border-accent/30 bg-accent/15 text-fg shadow-[var(--shadow-soft)]"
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
            {live?.text && <div className="text-body leading-[1.65] text-fg whitespace-pre-line">{live.text}</div>}
            <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta text-fg-2" onClick={() => void window.sinter.session.cancel(session.id)}>
              {t('chat.stop')}
            </button>
          </div>
        )}
      </div>

      <div className="p-3 border-t border-line-subtle shrink-0 bg-sidebar">
        <div className="rounded-[13px] border border-line bg-canvas p-2.5 shadow-[var(--shadow-soft)] focus-within:border-line-accent">
          <div className="flex items-center gap-2">
            {(page.url || attachment) && (
              <button
                className="l-btn text-meta text-accent-soft"
                title={attachment || page.url}
                aria-pressed={!!attachment}
                onClick={() => void link()}
              >
                {attachment ? t('desk.once') + ' ×' : t('desk.link')}
              </button>
            )}
            {isSlash && (
              <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-accent/25 text-accent-soft shrink-0">{t('chat.slashPill')}</span>
            )}
            <input
              aria-label={t('chat.placeholder')}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void submit()
                }
              }}
              className="flex-1 bg-transparent text-body text-fg placeholder:text-fg-2 outline-none"
              placeholder={t('chat.placeholder')}
            />
            <button
              type="button"
              aria-label={t('chat.send')}
              className="l-btn bg-accent text-on-accent hover:bg-[var(--accent-hover)] hover:text-on-accent h-7 px-2.5"
              onClick={() => void submit()}
              disabled={session.busy && !isSlash}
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

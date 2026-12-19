import { ArrowUp, Check, FilePlus, ListChecks, MessagesSquare, Settings } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLearning } from '../store/learning'
import { useNewQuestion } from '../store/newQuestion'
import { useSettingsDialog } from '../store/settings'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { reportImport } from '../shell/imports'

/** Center pane when no session is open (prototype, confirmed for 1B). */
export function NoSession({ onOpenQueue }: { onOpenQueue: () => void }) {
  const { t } = useTranslation()
  // R-DESK-19: with no model to talk to, the way in is a short list of three steps and one button that starts the first.
  const providers = useWorkspace((s) => s.providers)
  const hasSource = useWorkspace((s) => s.view?.raw.some((f) => f.indexed) ?? false)
  // The model setup is read when the screen opens, whenever the provider status changes, and when the settings dialog closes.
  const settingsOpen = useSettingsDialog((s) => s.open)
  const [config, setConfig] = useState<'loading' | 'error' | boolean>('loading')
  const [attempt, setAttempt] = useState(0)
  const [importing, setImporting] = useState(false)
  useEffect(() => {
    if (settingsOpen) return
    let live = true
    void window.sinter.settings.get().then(
      (v) => live && setConfig(v.providers.length > 0 && !!(v.routing.chat_primary ?? v.overrides?.chat_primary)),
      () => live && setConfig('error')
    )
    return () => {
      live = false
    }
  }, [providers, settingsOpen, attempt])
  const configured = typeof config === 'boolean' ? config : null
  const loading = config === 'loading'
  const hasSession = useWorkspace((s) => (s.view?.sessions.length ?? 0) > 0)
  // R-DESK-19: the steps follow what is really true — model ready, a source ingested, a first session — and the main button follows the first one still open.
  const done = [configured === true, hasSource, hasSession]
  const current = done.indexOf(false)
  const guide = configured !== null && current >= 0
  // Once a model is ready the first question can be typed right here: it joins the queue and opens as its own conversation.
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  // Enter that only confirms a word in an input method does not send the question.
  const composing = useRef(false)
  const created = useRef<{ text: string; id: string } | null>(null)
  // The box grows with its text, up to its maximum height (a fallback where `field-sizing` is not supported).
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    // One mechanism sizes the box; with no text it goes back to its natural one-row height.
    if (question && el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`
    else el.style.height = ''
  }, [question, configured])
  const ask = async () => {
    const text = question.trim()
    if (!text || asking) return
    setAsking(true)
    try {
      // A question that was queued but did not open is reworded, not queued a second time, when the text is edited before trying again.
      if (!created.current) created.current = { text, id: (await window.sinter.queue.add(text)).id }
      else if (created.current.text !== text) {
        const old = created.current.id
        // The queued question may have been deleted or opened elsewhere since: then this is a new question, not a reword of that one.
        created.current = { text, id: (await window.sinter.queue.reword(old, text).catch((e: Error) => (/Unknown question|Only a question you typed/.test(e.message) ? window.sinter.queue.add(text) : Promise.reject(e)))).id }
      }
      await useLearning.getState().explore(created.current.id)
      created.current = null
      setQuestion('')
    } catch {
      toast({
        tone: 'warn',
        title: t('chat.askFailed'),
        detail: created.current ? t('chat.askQueued', { text: text.slice(0, 80) }) : text.slice(0, 80),
        ...(created.current ? { action: { label: t('chat.openQueue'), run: onOpenQueue } } : {})
      })
    } finally {
      setAsking(false)
    }
  }
  // Until the setup is known no button is the main one, so the main one does not jump when it arrives.
  const main = (on: boolean) => (!loading && on ? 'l-btn-primary' : 'l-btn-subtle')
  const step = (n: number, label: string, done: boolean, on: boolean) => (
    <li
      key={n}
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-meta ${done ? 'border-mastered/40 bg-mastered/10 text-mastered' : on ? 'border-accent text-accent-soft' : 'border-line-subtle text-fg-3'}`}
      aria-current={on ? 'step' : undefined}
      data-done={done || undefined}
    >
      {done ? <Check className="w-3 h-3" aria-hidden /> : `${n}.`} {label}
    </li>
  )
  return (
    <div className="h-full flex items-center justify-center px-6 py-10 animate-view-in bg-canvas" data-testid="no-session">
      <div className="max-w-[380px] text-center">
        <div className="mx-auto mb-3 w-10 h-10 rounded-xl flex items-center justify-center bg-accent/10 text-accent-fg">
          <MessagesSquare className="w-5 h-5" />
        </div>
        <h2 className="text-body font-semibold text-fg">{t('chat.noSessionTitle')}</h2>
        <p className="mt-1.5 text-ui text-fg-2 leading-relaxed">{t('chat.noSessionBody')}</p>
        {guide && (
          <ol className="mt-3 flex flex-wrap items-center justify-center gap-1.5" data-testid="onboarding">
            {step(1, t('chat.step.model'), done[0]!, current === 0)}
            {step(2, t('chat.step.source'), done[1]!, current === 1)}
            {step(3, t('chat.step.explore'), done[2]!, current === 2)}
          </ol>
        )}
        {/* While the setup is still being read the steps keep their place, so nothing jumps when they appear. */}
        {loading && <div className="mt-3 h-6" aria-busy="true" data-testid="onboarding-pending" />}
        {config === 'error' && (
          <p className="mt-3 text-meta text-danger" role="alert">
            {t('chat.configCheckFailed')}{' '}
            <button type="button" className="underline" onClick={() => (setConfig('loading'), setAttempt((n) => n + 1))}>
              {t('desk.retry')}
            </button>
          </p>
        )}
        {configured === true && (
          <form
            className="mt-4 flex items-end gap-2 rounded-[13px] border border-line bg-canvas p-2 shadow-[var(--shadow-soft)] focus-within:border-line-accent"
            onSubmit={(e) => {
              e.preventDefault()
              if (composing.current) return
              void ask()
            }}
          >
            <textarea ref={box} rows={1} readOnly={asking} onCompositionStart={() => (composing.current = true)} onCompositionEnd={() => setTimeout(() => (composing.current = false), 0)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composing.current) {
                e.preventDefault()
                void ask()
              }
            }} className="resize-none max-h-[200px] min-w-0 flex-1 bg-transparent outline-none text-body text-fg placeholder:text-fg-2" aria-label={t('chat.askFirst')} placeholder={t('chat.askFirst')} value={question} onChange={(e) => setQuestion(e.target.value)} />
            <button type="submit" className="l-btn l-btn-primary h-7 px-2.5" aria-label={t('chat.send')} disabled={!question.trim() || asking}>
              {asking ? t('desk.loading') : <ArrowUp className="w-3.5 h-3.5" />}
            </button>
          </form>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {guide && current === 0 && (
            <button type="button" className="l-btn l-btn-primary h-7 px-3 text-ui" onClick={() => useSettingsDialog.getState().show()}>
              <Settings className="w-3.5 h-3.5" />
              {t('chat.configureFirst')}
            </button>
          )}
          <button type="button" className={`l-btn ${main(!(guide && current < 2))} h-7 px-3 text-ui`} onClick={onOpenQueue}>
            <ListChecks className="w-3.5 h-3.5" />
            {t('chat.openQueue')}
          </button>
          <button
            type="button"
            className="l-btn !border-transparent !bg-transparent text-fg-2 hover:text-fg h-7 px-3 text-ui"
            onClick={() => {
              useNewQuestion.getState().setOpen(true)
              onOpenQueue()
            }}
          >
            {t('queue.newQuestion')}
          </button>
          <button
            type="button"
            className={`l-btn ${main(guide && current === 1)} h-7 px-3 text-ui`}
            disabled={importing}
            onClick={() => {
              setImporting(true)
              void window.sinter.ingest
                .pick()
                .then(reportImport)
                .catch(() => toast({ tone: 'warn', title: t('chat.importFailed') }))
                .finally(() => setImporting(false))
            }}
          >
            <FilePlus className="w-3.5 h-3.5" />
            {t('chat.ingestDocument')}
          </button>
        </div>
      </div>
    </div>
  )
}

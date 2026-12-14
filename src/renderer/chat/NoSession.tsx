import { FilePlus, ListChecks, MessagesSquare, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNewQuestion } from '../store/newQuestion'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'

/** Center pane when no session is open (prototype, confirmed for 1B). */
export function NoSession({ onOpenQueue }: { onOpenQueue: () => void }) {
  const { t } = useTranslation()
  // R-DESK-19: with no model to talk to, the way in is a short list of three steps and one button that starts the first.
  const providers = useWorkspace((s) => s.providers)
  const hasSource = useWorkspace((s) => s.view?.raw.some((f) => f.indexed) ?? false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void window.sinter.settings.get().then(
      (v) => live && setConfigured(v.providers.length > 0 && !!(v.routing.chat_primary ?? v.overrides?.chat_primary)),
      () => live && setConfigured(null)
    )
    return () => {
      live = false
    }
  }, [providers])
  const hasSession = useWorkspace((s) => (s.view?.sessions.length ?? 0) > 0)
  // R-DESK-19: the steps follow what is really true — model ready, a source ingested, a first session — and the main button follows the first one still open.
  const done = [configured === true, hasSource, hasSession]
  const current = done.indexOf(false)
  const guide = configured !== null && current >= 0
  const step = (n: number, label: string, done: boolean, on: boolean) => (
    <li key={n} className={`px-2.5 py-0.5 rounded-full border text-meta ${on ? 'border-accent text-accent-soft' : 'border-line-subtle text-fg-3'} ${done ? 'line-through' : ''}`} aria-current={on ? 'step' : undefined}>
      {n}. {label}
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
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {guide && current === 0 && (
            <button type="button" className="l-btn l-btn-primary h-7 px-3 text-ui" onClick={() => useSettingsDialog.getState().show()}>
              <Settings className="w-3.5 h-3.5" />
              {t('chat.configureFirst')}
            </button>
          )}
          <button type="button" className={`l-btn ${guide && current < 2 ? 'l-btn-subtle' : 'l-btn-primary'} h-7 px-3 text-ui`} onClick={onOpenQueue}>
            <ListChecks className="w-3.5 h-3.5" />
            {t('chat.openQueue')}
          </button>
          <button
            type="button"
            className="l-btn l-btn-subtle h-7 px-3 text-ui"
            onClick={() => {
              useNewQuestion.getState().setOpen(true)
              onOpenQueue()
            }}
          >
            {t('queue.newQuestion')}
          </button>
          <button type="button" className={`l-btn ${guide && current === 1 ? 'l-btn-primary' : 'l-btn-subtle'} h-7 px-3 text-ui`} onClick={() => void window.sinter.ingest.pick()}>
            <FilePlus className="w-3.5 h-3.5" />
            {t('chat.ingestDocument')}
          </button>
        </div>
      </div>
    </div>
  )
}

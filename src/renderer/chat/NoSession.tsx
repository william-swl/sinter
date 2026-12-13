import { FilePlus, ListChecks, MessagesSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNewQuestion } from '../store/newQuestion'

/** Center pane when no session is open (prototype, confirmed for 1B). */
export function NoSession({ onOpenQueue }: { onOpenQueue: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="h-full flex items-center justify-center px-6 py-10 animate-view-in bg-canvas" data-testid="no-session">
      <div className="max-w-[380px] text-center">
        <div className="mx-auto mb-3 w-10 h-10 rounded-xl flex items-center justify-center bg-accent/10 text-accent-fg">
          <MessagesSquare className="w-5 h-5" />
        </div>
        <h2 className="text-[14px] font-semibold text-fg">{t('chat.noSessionTitle')}</h2>
        <p className="mt-1.5 text-ui text-fg-2 leading-relaxed">{t('chat.noSessionBody')}</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button type="button" className="l-btn bg-accent text-on-accent hover:bg-[var(--accent-hover)] hover:text-on-accent h-7 px-3 text-ui" onClick={onOpenQueue}>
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
          <button type="button" className="l-btn l-btn-subtle h-7 px-3 text-ui" onClick={() => void window.sinter.ingest.pick()}>
            <FilePlus className="w-3.5 h-3.5" />
            {t('chat.ingestDocument')}
          </button>
        </div>
      </div>
    </div>
  )
}

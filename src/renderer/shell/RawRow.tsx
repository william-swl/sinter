import type { LucideIcon } from 'lucide-react'
import { Link2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IngestState, IngestStatus, WorkspaceView } from '../../shared/workspace'
import { useLearning } from '../store/learning'
import { linksTabId } from '../source/tab'
import { openRawFile } from '../source/open'
import { taskProblemText } from '../workspace/problems'
import { toast } from '../store/toasts'
import { ConfirmDelete } from '../ui/ConfirmDelete'

type RawFile = WorkspaceView['raw'][number]

/** Which of the three visible steps a state belongs to: parse, summarize, extract concepts (R-ING-24). */
export const INGEST_STEP: Partial<Record<IngestState, 1 | 2 | 3>> = { parsing: 1, rendering: 1, vision: 1, summarizing: 2, kickoff: 3 }

/** Seconds since it was mounted; keyed by the step so the clock restarts with each step. */
function Elapsed() {
  const { t } = useTranslation()
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <>{t('ingest.seconds', { count: Math.floor((now - start) / 1000) })}</>
}

/** One raw/ file with its ingest state (prototype `raw-ingest-status`). */
export function RawRow({ file, status, Icon, active }: { file: RawFile; status: IngestStatus | undefined; Icon: LucideIcon; active?: boolean }) {
  const { t } = useTranslation()
  const running = !!status && status.state !== 'failed' && status.state !== 'queued'
  const step = status ? INGEST_STEP[status.state] : undefined
  const failed = status?.state === 'failed'
  // While canceling the step is gone, but the bars stay (still, not pulsing) so the row does not shrink under the pointer.
  const [lastStep, setLastStep] = useState(step)
  if (step && step !== lastStep) setLastStep(step)
  // A row with no work (none, queued, failed) forgets its last step, so a later cancel does not show a stale one.
  else if ((!status || status.state === 'queued' || failed) && lastStep !== undefined) setLastStep(undefined)
  const shown = step ?? (status?.state === 'canceling' ? lastStep : undefined)
  const tone = failed ? 'bg-danger' : running ? 'bg-accent-fg' : !status && file.indexed ? 'bg-mastered' : 'bg-blind'
  const ingest = () => void window.sinter.ingest.file(file.file).catch(() => toast({ tone: 'warn', title: t('left.importFailed') }))
  const cancel = () => void window.sinter.ingest.cancel(file.file).catch(() => toast({ tone: 'warn', title: t('left.cancelFailed') }))
  const open = () => openRawFile(file.file, file.name, { indexed: file.indexed, busy: !!status, t })
  const [deleting, setDeleting] = useState(false)
  const remove = async () => {
    try {
      await window.sinter.ingest.delete(file.file)
      useLearning.getState().dropTabs({ file: file.file })
      setDeleting(false)
    } catch (e) {
      // The confirmation stays open, so another press tries again.
      toast({ tone: 'warn', title: t('desk.deleteFailed'), detail: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
  }

  return (
    <div className={`l-row !block !py-1 ${active ? 'active' : ''}`} title={file.file} data-testid="raw-row">
      <div className="flex items-center gap-1.5 reveal-host" data-testid="raw-head">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone}`} data-testid="raw-dot" />
        <Icon className="w-3.5 h-3.5 text-fg-3 shrink-0" />
        <button type="button" data-nav className="truncate flex-1 text-ui text-left" onClick={() => void open()}>
          {file.name}
        </button>
        <span className={`reveal-float ${status || !file.indexed ? 'reveal-inline' : ''}`}>
        <button className="text-fg-3 hover:text-fg shrink-0 p-0.5 disabled:opacity-40" disabled={!!status && !failed} title={t('desk.delete')} aria-label={`${t('desk.delete')} · ${file.name}`} onClick={() => setDeleting(true)}>
          <Trash2 className="w-3 h-3" />
        </button>
        {file.indexed && !failed && (
          <button
            className="text-fg-3 hover:text-fg shrink-0 p-0.5"
            title={t('sources.open.links')}
            aria-label={`${t('sources.open.links')} · ${file.name}`}
            onClick={() => useLearning.getState().show({ id: linksTabId(file.file), title: file.name, data: 'links' })}
          >
            <Link2 className="w-3 h-3" />
          </button>
        )}
        </span>
        {!status && !file.indexed && (
          <button className="text-meta px-1.5 rounded border border-line text-fg-2 hover:text-fg shrink-0" onClick={ingest}>
            {t('ingest.go')}
          </button>
        )}
        {!status && file.indexed && (
          <span className="text-meta text-mastered shrink-0" data-testid="raw-done" title={t('ingest.doneTip', { sections: file.sections ?? 0 })}>
            ✓ {t('ingest.ingested')}
          </span>
        )}
        {status && !failed && (
          <button type="button" className="text-meta text-fg-3 hover:text-fg shrink-0 px-1" onClick={cancel} disabled={status.state === 'canceling'} title={t('ingest.cancel')} aria-label={`${t('ingest.cancel')} · ${file.name}`} data-testid="raw-cancel">
            ✕
          </button>
        )}
        {failed && (
          <button className="text-meta text-accent-soft shrink-0" onClick={ingest}>
            {t('ingest.failed')}
          </button>
        )}
      </div>
      {file.render && !status && (
        <button
          type="button"
          className="block mt-0.5 ml-5 text-meta text-exploring text-left"
          onClick={open}
          data-testid="render-problem"
          title={`${t('render.summary', { pages: file.render.pages.join(', ') })} ${t(`render.cause.${file.render.cause}`, { pdf_pages: file.render.pdf_pages, slides: file.render.slides })}`}
        >
          ⚠ {t('render.chip', { count: file.render.pages.length })}
        </button>
      )}
      {deleting && (
        <ConfirmDelete title={t('desk.deleteRawTitle', { name: file.name })} onConfirm={remove} onClose={() => setDeleting(false)}>
          <p>{t('desk.deleteRawBody')}</p>
        </ConfirmDelete>
      )}
      {status && !failed && (
        <div className={`mt-0.5 ml-5 text-meta ${running ? 'text-accent-soft' : 'text-fg-3'}`} data-testid="raw-state">
          {t('ingest.' + status.state)}
          {status.progress && ` ${status.progress.done}/${status.progress.total}`}
          {running && (
            <>
              {' · '}
              <Elapsed key={status.state} />
            </>
          )}
          {step && <span className="text-2xs text-fg-3"> · {t('ingest.step', { step })}</span>}
        </div>
      )}
      {status && !failed && shown && (
        <>
          {status.progress && status.progress.total > 0 && (
            <div className="h-[3px] rounded-sm bg-inset mt-1 ml-5 overflow-hidden" role="progressbar" aria-label={t('ingest.' + status.state)} aria-valuemin={0} aria-valuemax={status.progress.total} aria-valuenow={status.progress.done}>
              <div className="h-full bg-accent-fg" style={{ width: `${Math.round((status.progress.done / status.progress.total) * 100)}%` }} />
            </div>
          )}
          <div className="flex gap-1 mt-1 ml-5" aria-hidden="true">
            {[1, 2, 3].map((i) => (
              <span key={i} className={`h-[3px] flex-1 rounded-sm ${i < shown ? 'bg-accent-fg' : i === shown ? `bg-accent-soft ${step ? 'animate-pulse' : ''}` : 'bg-inset'}`} />
            ))}
          </div>
        </>
      )}
      {failed && status?.problem && (
        <div className="mt-0.5 ml-5 text-2xs text-danger select-text" data-testid="raw-problem">
          {taskProblemText(t, status.problem)}
        </div>
      )}
    </div>
  )
}

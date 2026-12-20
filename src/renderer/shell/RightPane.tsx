import { modLabel } from '../../shared/shortcuts'
import { GraphView } from '../graph/GraphView'
import { ActivityView } from '../logs/ActivityView'
import { QueueView } from '../queue/QueueView'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const TABS = ['queue', 'graph', 'logs'] as const
type RightTab = (typeof TABS)[number]

const TAB_LABEL_KEY: Record<RightTab, string> = {
  queue: 'right.tabQueue',
  graph: 'right.tabGraph',
  logs: 'right.tabLogs'
}

/** `queueRequest` increases each time the rest of the app asks to see the queue; the pane keeps its other state. */
export function RightPane({ queueRequest = 0 }: { queueRequest?: number }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<RightTab>('queue')
  const [seenRequest, setSeenRequest] = useState(queueRequest)
  if (seenRequest !== queueRequest) {
    setSeenRequest(queueRequest)
    setTab('queue')
  }
  const count = useLearning((s) => s.queue.filter((q) => !q.archived && q.status !== 'resolved').length)
  const index = TABS.indexOf(tab)
  // R-GRAPH-04: what the map holds (a half-typed name, a delete question, a running refresh) belongs to the workspace it was opened in.
  const root = useWorkspace((s) => s.view?.root)

  return (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="h-9 px-2.5 flex items-center justify-between gap-2 border-b border-line-subtle shrink-0">
        <div className="seg-track flex-1" role="tablist">
          <div className="seg-indicator" style={{ width: 'calc((100% - 5px) / 3)', transform: `translateX(${index * 100}%)` }} />
          {TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`right-tab-${id}`}
              aria-controls={`right-panel-${id}`}
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
                e.preventDefault()
                const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!
                setTab(next)
                document.getElementById(`right-tab-${next}`)?.focus()
              }}
              onClick={() => setTab(id)}
              className={`relative z-[1] flex-1 h-6 rounded-[4px] text-dense font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-w-0 ${
                tab === id ? 'text-fg' : 'text-fg-2 hover:text-fg'
              }`}
            >
              <span className="truncate">{t(TAB_LABEL_KEY[id])}</span>
              {id === 'queue' && <span className="font-mono-num text-2xs px-1 rounded bg-ink/10 text-fg">{count}</span>}
            </button>
          ))}
        </div>
        <span className="sr-only">{t('right.titleTip', { key: modLabel('3') })}</span>
      </div>

      {/* All three stay mounted, so a half-typed question, a filter or a scroll position survives a visit to another tab. */}
      {TABS.map((id) => (
        <div key={id} id={`right-panel-${id}`} role="tabpanel" aria-labelledby={`right-tab-${id}`} hidden={tab !== id} className="flex-1 min-h-0 overflow-y-auto">
          {id === 'queue' && <QueueView />}
          {id === 'graph' && <GraphView key={root} />}
          {id === 'logs' && <ActivityView />}
        </div>
      ))}
    </div>
  )
}

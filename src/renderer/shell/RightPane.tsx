import { GraphView } from '../graph/GraphView'
import { LogsView } from '../logs/LogsView'
import { QueueView } from '../queue/QueueView'
import { useLearning } from '../store/learning'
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
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`relative z-[1] flex-1 h-6 rounded-[4px] text-dense font-medium flex items-center justify-center gap-1.5 transition-colors ${
                tab === id ? 'text-fg' : 'text-fg-2 hover:text-fg'
              }`}
            >
              <span>{t(TAB_LABEL_KEY[id])}</span>
              {id === 'queue' && <span className="font-mono-num text-2xs px-1 rounded bg-ink/10 text-fg">{count}</span>}
            </button>
          ))}
        </div>
        <span className="kbd shrink-0">⌘3</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto" role="tabpanel">
        {tab === 'queue' && <QueueView />}
        {tab === 'graph' && <GraphView />}
        {tab === 'logs' && <LogsView />}
      </div>
    </div>
  )
}

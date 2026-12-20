import { useTranslation } from 'react-i18next'
import type { ProviderEntry, RouteEntry, SettingsView } from '../../shared/settings'
import type { TaskType } from '../../shared/schema'
import { savedTokens, type CacheStats } from '../../shared/workspace'

/** R-PROV-24: where each task sits in the three stages (intake · exploring · verifying). */
const NODE_W = 212
const NODE_H = 84
const COL_X = [0, 310, 620]
const SPOT: Record<TaskType, { col: 0 | 1 | 2; y: number }> = {
  pdf_vision: { col: 0, y: 0 },
  raw_router: { col: 0, y: 130 },
  chat_primary: { col: 1, y: 0 },
  queue_resolver: { col: 1, y: 110 },
  session_summarizer: { col: 1, y: 220 },
  wiki_compiler: { col: 1, y: 330 },
  evidence_auditor: { col: 2, y: 165 },
  adversarial_auditor: { col: 2, y: 330 }
}
/** `dashed` edges are conditional: the PDF reader only runs for scanned pages. */
const EDGES: { from: TaskType; to: TaskType; dashed?: boolean }[] = [
  { from: 'pdf_vision', to: 'raw_router', dashed: true },
  { from: 'raw_router', to: 'chat_primary' },
  { from: 'raw_router', to: 'wiki_compiler' },
  { from: 'chat_primary', to: 'queue_resolver' },
  { from: 'chat_primary', to: 'session_summarizer' },
  { from: 'chat_primary', to: 'wiki_compiler' },
  { from: 'wiki_compiler', to: 'evidence_auditor' },
  { from: 'evidence_auditor', to: 'adversarial_auditor' }
]
/** The frequent background tasks that gain from sharing one model's prompt cache. */
export const LIGHT_TASKS: TaskType[] = ['raw_router', 'queue_resolver', 'session_summarizer']
/** Tasks whose slow command-line start is felt, since they run on every message. */
const LATENCY_TASKS: TaskType[] = ['raw_router', 'queue_resolver']

const trigger = (task: TaskType): 'foreground' | 'background' | 'conditional' => (task === 'chat_primary' ? 'foreground' : task === 'pdf_vision' ? 'conditional' : 'background')

const same = (a?: RouteEntry, b?: RouteEntry) => !!a && !!b && a.provider === b.provider && a.model === b.model

/** R-AUD-06: the check needs a declared family that differs from the compiler's; this is the same comparison, drawn. */
export function sameFamily(a?: RouteEntry, b?: RouteEntry): boolean {
  const x = a?.family?.trim().toLowerCase()
  return !!x && x === b?.family?.trim().toLowerCase()
}

/** The tasks that share a (provider, model) with at least one other frequent background task. */
export function cachePool(route: (task: TaskType) => RouteEntry | undefined, tasks: readonly TaskType[]): Set<TaskType> {
  const light = LIGHT_TASKS.filter((t) => tasks.includes(t) && route(t))
  return new Set(light.filter((t) => light.some((o) => o !== t && same(route(o), route(t)))))
}

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))

/** What the cache did for one task: the chat task's numbers are the sessions', the rest are the background totals. */
function taskCache(stats: CacheStats | null, task: TaskType): { rate: number | null; saved: number } | null {
  if (!stats) return null
  const [input, read] =
    task === 'chat_primary'
      ? stats.sessions.reduce<[number, number]>((a, s) => [a[0] + s.input, a[1] + s.cacheRead], [0, 0])
      : (([b]) => [b?.input ?? 0, b?.cacheRead ?? 0] as [number, number])(stats.background.filter((b) => b.task === task))
  return input > 0 ? { rate: Math.min(1, read / input), saved: savedTokens(read) } : null
}

export function ModelFlowGraph({
  view,
  scope,
  entries,
  selected,
  lit,
  running,
  affinity,
  stats,
  onSelect
}: {
  view: SettingsView
  scope: 'global' | 'project'
  /** The routes of the shown scope, with what is still being chosen. */
  entries: Partial<Record<TaskType, RouteEntry>>
  selected: TaskType | null
  lit: string | null
  running: ReadonlySet<TaskType>
  affinity: boolean
  stats: CacheStats | null
  onSelect: (task: TaskType) => void
}) {
  const { t } = useTranslation()
  const tasks = view.tasks.filter((x) => x in SPOT)
  const provider = (id?: string): ProviderEntry | undefined => view.providers.find((p) => p.id === id)
  // In the project view an unset task shows the shared route it falls back to.
  const effective = (task: TaskType): RouteEntry | undefined => entries[task] ?? (scope === 'project' ? view.routing[task] : undefined)
  const pool = cachePool(effective, tasks)
  const warn = tasks.includes('wiki_compiler') && tasks.includes('adversarial_auditor') && sameFamily(effective('wiki_compiler'), effective('adversarial_auditor'))
  // R-PROV-24: seen from the shared default, this project's own routes may still put the two on one family.
  const projectClash =
    scope === 'global' && !!view.overrides && !warn && tasks.includes('wiki_compiler') && tasks.includes('adversarial_auditor') &&
    sameFamily(view.overrides.wiki_compiler ?? view.routing.wiki_compiler, view.overrides.adversarial_auditor ?? view.routing.adversarial_auditor)
  const at = (task: TaskType) => ({ x: COL_X[SPOT[task].col]!, y: SPOT[task].y })
  // The last column's curves bulge past its cards, so the drawing is wider than the cards.
  const width = COL_X[2]! + NODE_W + 56
  const height = Math.max(...tasks.map((x) => SPOT[x].y), 0) + NODE_H + 40
  const edge = (from: TaskType, to: TaskType) => {
    const a = at(from)
    const b = at(to)
    const y1 = a.y + NODE_H / 2
    const y2 = b.y + NODE_H / 2
    if (SPOT[from].col === SPOT[to].col) {
      // Same column: leave and enter on the right side and bulge outwards, so the line never crosses a card in between.
      const x = a.x + NODE_W
      const bulge = 28 + Math.min(40, Math.abs(y2 - y1) / 8)
      return `M ${x} ${y1} C ${x + bulge} ${y1}, ${x + bulge} ${y2}, ${x} ${y2}`
    }
    const x1 = a.x + NODE_W
    const mid = (b.x - x1) / 2
    return `M ${x1} ${y1} C ${x1 + mid} ${y1}, ${b.x - mid} ${y2}, ${b.x} ${y2}`
  }
  return (
    <div className="overflow-x-auto p-2" data-testid="flow-graph">
      <div className="relative mt-2" style={{ width, height: height + 24 }}>
        {(['stageIntake', 'stageExplore', 'stageVerify'] as const).map((s, i) => (
          <div key={s} className="absolute top-0 text-2xs font-semibold uppercase tracking-wide text-fg-3" style={{ left: COL_X[i] }}>
            {i + 1} · {t(`settings.${s}`)}
          </div>
        ))}
        <svg className="absolute left-0 pointer-events-none" style={{ top: 24 }} width={width} height={height} aria-hidden="true">
          {EDGES.filter((e) => tasks.includes(e.from) && tasks.includes(e.to)).map((e) => {
            const on = running.has(e.from) || running.has(e.to)
            return <path key={`${e.from}-${e.to}`} d={edge(e.from, e.to)} fill="none" strokeWidth={on ? 2 : 1.4} strokeDasharray={e.dashed ? '4 5' : undefined} className={`${on ? 'flow-edge-run stroke-accent' : 'stroke-line-strong'}`} data-edge={`${e.from}>${e.to}`} />
          })}
          {warn && (
            <path d={`M ${at('wiki_compiler').x + NODE_W} ${at('wiki_compiler').y + NODE_H / 2 + 14} L ${at('adversarial_auditor').x} ${at('adversarial_auditor').y + NODE_H / 2 + 14}`} className="stroke-exploring" strokeWidth={2} strokeDasharray="7 5" fill="none" data-testid="family-warning-line" />
          )}
        </svg>
        <div className="absolute left-0" style={{ top: 24, width, height }}>
          {tasks.map((task) => {
            const route = effective(task)
            const own = entries[task]
            const prov = provider(route?.provider)
            const cache = taskCache(stats, task)
            const name = t(`settings.taskInfo.${task}.name`)
            const slow = prov?.type === 'cli' && LATENCY_TASKS.includes(task)
            const { x, y } = at(task)
            return (
              <button
                key={task}
                type="button"
                data-task={task}
                data-lit={task === lit ? 'true' : undefined}
                data-running={running.has(task) || undefined}
                data-pool={affinity && pool.has(task) ? 'true' : undefined}
                aria-pressed={selected === task}
                aria-label={name}
                onClick={() => onSelect(task)}
                className={`absolute text-left rounded-lg border p-2 bg-elevated hover:border-line-accent focus-visible:outline-2 ${selected === task ? 'border-accent ring-1 ring-accent' : 'border-line-subtle'} ${task === lit ? 'ring-2 ring-accent' : ''} ${affinity && pool.has(task) ? 'outline outline-2 -outline-offset-2 outline-dashed outline-mastered/70' : ''}`}
                style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="text-ui text-fg truncate">{name}</span>
                  <span className="text-2xs text-fg-3 shrink-0">{scope === 'project' ? (own ? t('settings.overridden') : t('settings.inherited')) : t(`settings.trigger_${trigger(task)}`)}</span>
                </span>
                <span className="mt-1 block truncate text-xs font-mono-num text-fg-body" title={route ? `${route.provider} · ${route.model}` : undefined}>
                  {route ? `${route.provider} · ${route.model || t('chooseModel')}` : t('settings.unrouted')}
                </span>
                <span className="mt-1 flex items-center justify-between gap-1 text-2xs text-fg-3 min-w-0">
                  <span className="truncate min-w-0" data-testid={`cache-${task}`}>{cache ? `${Math.round((cache.rate ?? 0) * 100)}% · ${t('settings.cacheSaved', { n: k(cache.saved) })}` : t('settings.noCacheYet')}</span>
                  {affinity && pool.has(task) && <span className="text-mastered shrink-0">{t('settings.cachePool')}</span>}
                  {slow && <span className="text-exploring shrink-0" data-testid="cli-latency">{t('settings.cliSlow')}</span>}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      {projectClash && (
        <p role="status" className="m-0 mt-2 p-2 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04] text-meta text-fg-body" data-testid="family-warning-project">
          {t('settings.sameFamilyProject')}
        </p>
      )}
      {warn && (
        <p role="alert" className="m-0 mt-2 p-2 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04] text-meta text-fg-body" data-testid="family-warning">
          {t('settings.sameFamily')}
        </p>
      )}
    </div>
  )
}

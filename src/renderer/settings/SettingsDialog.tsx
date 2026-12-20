import { useCallback, useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { DetectedCli, Protocol, ProviderEntry, RouteEntry, SettingsView, TestResult } from '../../shared/settings'
import type { TaskType } from '../../shared/schema'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'
import { Modal } from '../ui/Modal'
import { onEscape } from '../ui/menu'
import { ProviderPanel } from '../workspace/ProviderPanel'
import { SEARCH_ENGINES, type SearchEngine } from '../../shared/address'
import { toast } from '../store/toasts'
import { useSearchEngine, setSearchEngine } from '../browser/engine'
import { healthProblemText } from '../workspace/problems'
import { ModelFlowGraph, LIGHT_TASKS } from './ModelFlowGraph'
import { NodeConfigPopover } from './NodeConfigPopover'
import { ModelPicker, modelGroups } from './ModelPicker'
import type { CacheStats } from '../../shared/workspace'

/** R-PROV-17 / R-PROV-18: providers, API keys and routing (prototype `settings-providers`). */
export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open)
  return open ? <Dialog /> : null
}

/** `sk-ant-…` keys are Anthropic's; everything else is assumed OpenAI-compatible. */
export const guessProtocol = (key: string): Protocol | null => (key.startsWith('sk-ant-') ? 'anthropic' : key.length >= 3 ? 'openai_compatible' : null)

const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const MODEL_REQUIRED = 'model_required'
/** A route that could not be written: the error is already on show, and the dialog stays open on what was typed. */
const SAVE_FAILED = 'save_failed'

function Dialog() {
  const { t } = useTranslation()
  const hide = useSettingsDialog((s) => s.hide)
  const health = useWorkspace((s) => s.providers)
  const [view, setView] = useState<SettingsView | null>(null)
  const [editing, setEditing] = useState<ProviderEntry | 'new' | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [confirmShared, setConfirmShared] = useState(false)
  const [discard, setDiscard] = useState<{ run: () => void } | null>(null)
  // R-PROV-23: one list refresh at a time; its answer is dropped once the dialog is gone.
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set())
  // R-PROV-27: what was found on this machine; one search at a time, and an answer that is no longer the newest is dropped.
  const [detected, setDetected] = useState<DetectedCli[] | null>(null)
  const [detecting, setDetecting] = useState(true)
  const detectSeq = useRef(0)
  // These outlive the routes' remounts: a change that went through must not send the person back to the shared view or fold the flow.
  const [scope, setScope] = useState<'global' | 'project'>('global')
  const [affinity, setAffinity] = useState(true)
  const [flowOpen, setFlowOpen] = useState(() => !!useSettingsDialog.getState().task)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])
  // R-PROV-19: providers and the routing of tasks are two tabs; a failure that names a task opens the second and lights that task's row.
  const focusTask = useSettingsDialog((s) => s.task)
  const ask = useSettingsDialog((s) => s.ask)
  const wantsPipeline = useSettingsDialog((s) => s.pipeline)
  const [tab, setTab] = useState<'pipeline' | 'general'>('pipeline')
  const engine = useSearchEngine()
  // R-PROV-17: the routing tables register how to commit what is still being typed, so closing never drops it.
  const flush = useRef<() => Promise<void>>(async () => {})
  const providerDirty = useRef(false)
  const confirmProvider = (run: () => void) => {
    if (providerDirty.current) setDiscard({ run })
    else run()
  }
  // A task named while the dialog is already open (a second failure's "Open settings") switches the tab too:
  // asking first only when the provider form holds changes, like a click on the tab does.
  const seenAsk = useRef(ask)
  useEffect(() => {
    if (ask === seenAsk.current) return
    seenAsk.current = ask
    if (focusTask || wantsPipeline) confirmProvider(() => (setEditing(null), setTab('pipeline'), setFlowOpen(true)))
  })
  const close = useCallback(async () => {
    try {
      await flush.current()
    } catch (e) {
      // Whatever stopped the save keeps the dialog open on it: closing would drop what was typed without a word.
      if ((e as Error).message === MODEL_REQUIRED) return (setTab('pipeline'), setFlowOpen(true))
      if ((e as Error).message === SAVE_FAILED) return setFlowOpen(true)
      return setError(clean(e as Error))
    }
    hide()
  }, [hide])

  /** Resolves false when the settings could not be read; that error is then what the dialog shows. */
  const load = useCallback(
    () =>
      window.sinter.settings.get().then(
        (v) => (setView(v), setError(''), true),
        (e: Error) => (setError(clean(e)), false)
      ),
    []
  )
  useEffect(() => {
    void load()
  }, [load])

  const detect = useCallback(async (fresh = false) => {
    const mine = ++detectSeq.current
    setDetecting(true)
    try {
      const found = await window.sinter.settings.detectClis(fresh)
      if (mine === detectSeq.current && mounted.current) setDetected(found)
    } catch {
      if (mine === detectSeq.current && mounted.current) setDetected((prev) => prev ?? [])
    } finally {
      if (mine === detectSeq.current && mounted.current) setDetecting(false)
    }
  }, [])
  // The first look runs as the dialog opens (the login shell is read afresh, so a tool installed a moment ago is seen).
  useEffect(() => {
    const mine = ++detectSeq.current
    const done = () => mine === detectSeq.current && mounted.current
    window.sinter.settings.detectClis(true).then(
      (found) => done() && (setDetected(found), setDetecting(false)),
      () => done() && (setDetected((prev) => prev ?? []), setDetecting(false))
    )
  }, [])

  const refresh = async (id: string) => {
    if (refreshing.has(id)) return
    setRefreshing((prev) => new Set(prev).add(id))
    try {
      const r = await window.sinter.settings.refreshModels(id)
      if (!mounted.current) return
      if (r.ok) toast({ tone: 'success', title: t('settings.refreshed', { n: r.models.length }) })
      else toast({ tone: 'warn', title: t('settings.refreshFailed'), detail: r.problem ? healthProblemText(t, r.problem) : r.detail })
      await load()
    } catch (e) {
      if (mounted.current) toast({ tone: 'error', title: t('settings.refreshFailed'), detail: clean(e as Error) })
    } finally {
      if (mounted.current) setRefreshing((prev) => new Set([...prev].filter((x) => x !== id)))
    }
  }

  /** Resolves true when the change was written; a failure is shown at the top of the dialog. */
  const run = async (job: () => Promise<unknown>): Promise<boolean> => {
    setError('')
    try {
      await job()
      await load()
      return true
    } catch (e) {
      // What was written before the failure is on disk: show it, then say what went wrong. If it cannot even be read, that is the newer news and stays.
      if (await load()) setError(clean(e as Error))
      return false
    }
  }
  // R-PROV-17: removing a provider or going back to the shared settings is one change at a time, and first saves any route text that was typed but not yet committed.
  const [busy, setBusy] = useState(false)
  // A change that went through leaves nothing typed or half-chosen behind: the routes start afresh from what was written.
  const [epoch, setEpoch] = useState(0)
  const root = useWorkspace((s) => s.view?.root ?? '')
  const change = async (job: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try {
      // A route still missing its model stops the change and shows that row, as closing does.
      const blocked = await flush.current().then(
        () => false,
        (e: Error) => (e.message !== MODEL_REQUIRED && e.message !== SAVE_FAILED && setError(clean(e)), true)
      )
      if (blocked) return setTab('pipeline')
      if (await run(job)) setEpoch((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  const cliIds: string[] = detected?.map((d) => d.id) ?? []
  const [moreModels, setMoreModels] = useState<ReadonlySet<string>>(new Set())
  const recheck = async () => {
    // One look at everything: the shell's environment is read again, the providers are probed, and the tools are searched for.
    await Promise.allSettled([window.sinter.providers.recheck(), detect(true)])
  }
  /** A provider that failed its check says why; when the check gave no reason its own detail is shown, so the card is never silent. */
  const failure = (h: { ok: boolean | null; problem?: Parameters<typeof healthProblemText>[1]; detail?: string } | undefined) =>
    h?.ok === false && <div className="text-xs text-danger">{h.problem ? healthProblemText(t, h.problem) : h.detail || t('settings.providerFailed')}</div>
  const removeNote = (p: ProviderEntry) =>
    removing === p.id && (
      <div className="mt-1.5 text-xs text-danger" role="alert" data-testid="remove-confirm">
        {p.type === 'api_key' && p.key === 'saved' ? t('settings.removeAndKey', { id: p.id }) : t('settings.removeAsk', { id: p.id })}
      </div>
    )
  const actions = (p: ProviderEntry) =>
    removing === p.id ? (
      <>
        <button
          className="l-btn px-2 border-danger text-danger"
          disabled={busy}
          aria-busy={busy}
          onClick={() => {
            setRemoving(null)
            void change(() => window.sinter.settings.removeProvider(p.id))
          }}
        >
          {t('settings.confirmRemove')}
        </button>
        <button key="cancel-remove" className="l-btn l-btn-subtle px-2" autoFocus onClick={() => setRemoving(null)}>
          {t('settings.cancel')}
        </button>
      </>
    ) : (
      <>
        <button className="l-btn l-btn-subtle px-2" aria-label={`${t('settings.refreshModels')} · ${p.id}`} aria-busy={refreshing.has(p.id)} disabled={refreshing.has(p.id)} onClick={() => void refresh(p.id)}>
          ↻
        </button>
        <button className="l-btn l-btn-subtle px-2" onClick={() => confirmProvider(() => setEditing(p))}>
          {t('settings.edit')}
        </button>
        <button className="l-btn l-btn-subtle px-2 text-fg-3 hover:text-danger" onClick={() => setRemoving(p.id)}>
          {t('settings.remove')}
        </button>
      </>
    )
  /** R-PROV-27: one tool found (or not) on this machine, with its state, its models and what can be done with it. */
  const cliCard = (tool: DetectedCli) => {
    const p = view?.providers.find((x) => x.id === tool.id)
    const h = health?.providers.find((x) => x.id === tool.id)
    const name = tool.dialect === 'claude' ? 'Claude Code CLI' : 'Codex CLI'
    const dot = !tool.installed ? 'bg-blind' : h?.ok === false ? 'bg-danger' : tool.authStatus === 'unauthenticated' ? 'bg-exploring' : 'bg-mastered'
    const state = !tool.installed
      ? t('settings.cliNotInstalled', { command: tool.dialect })
      : tool.authStatus === 'ready'
        ? t('settings.cliReady')
        : tool.authStatus === 'unauthenticated'
          ? t('settings.cliUnauth')
          : t('settings.cliUnknown')
    const all = moreModels.has(tool.id)
    const shown = all ? tool.models : tool.models.slice(0, 4)
    return (
      <div key={tool.id} className={`p-2.5 rounded-lg border ${tool.installed ? 'border-line-subtle' : 'border-dashed border-line-subtle opacity-80'}`} data-testid="cli-card" data-cli={tool.id} onKeyDown={removing === tool.id ? onEscape(() => setRemoving(null)) : undefined}>
        <div className="flex items-center gap-1.5">
          <span className={`inline-block w-1.5 h-1.5 rounded-full ${dot}`} />
          <b className="text-fg">{name}</b>
          {tool.version && <span className="ml-auto font-mono-num text-2xs text-fg-3 truncate">{tool.version}</span>}
        </div>
        <div className="mt-1 text-xs text-fg-2" data-testid="cli-state">{state}</div>
        {failure(h)}
        {tool.installed && shown.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1" data-testid="cli-models">
            {shown.map((m) => (
              <span key={m.id} className={`px-2 rounded-full border text-2xs font-mono-num ${m.isDefault ? 'border-line-accent text-accent-soft' : 'border-line-subtle text-fg-2'}`}>
                {m.id}
                {m.isDefault ? ` · ${t('settings.cliDefault')}` : ''}
              </span>
            ))}
            {tool.models.length > 4 && (
              <button type="button" className="px-2 rounded-full border border-line-subtle text-2xs text-fg-2 hover:text-fg" aria-expanded={all} onClick={() => setMoreModels((prev) => (all ? new Set([...prev].filter((x) => x !== tool.id)) : new Set(prev).add(tool.id)))}>
                {all ? t('settings.cliLess') : `+${tool.models.length - 4}`}
              </button>
            )}
          </div>
        )}
        {tool.installed && tool.cacheMissing && <div className="mt-1.5 text-xs text-exploring" data-testid="cli-cache-missing">{t('settings.cliCacheMissing', { command: tool.dialect })}</div>}
        {removeNote(p ?? ({ id: tool.id, type: 'cli', key: 'not_needed', scope: 'global' } as ProviderEntry))}
        <div className="mt-2 flex items-center gap-1">
          {p ? (
            actions(p)
          ) : (
            tool.installed && (
              <button type="button" className="l-btn l-btn-primary px-2" disabled={busy} aria-busy={busy} onClick={() => void change(() => window.sinter.settings.saveProvider({ type: 'cli', id: tool.id, scope: 'global', command: tool.dialect }))}>
                {t('settings.cliEnable')}
              </button>
            )
          )}
        </div>
      </div>
    )
  }

  return (
    <Modal title={t('settings.title')} subtitle={`${t(tab === 'pipeline' ? 'settings.tabPipeline' : 'settings.tabGeneral')}${tab === 'pipeline' ? ` · ${t('settings.keysNote')}` : ''}`} onClose={() => discard ? setDiscard(null) : confirmProvider(() => void close())} width="w-[960px] max-w-[94vw]">
      {discard && <Modal title={t('providerDiscard')} onClose={() => setDiscard(null)}>
        <div className="flex justify-end gap-2">
          <button className="l-btn l-btn-sm" autoFocus onClick={() => setDiscard(null)}>{t('keepProvider')}</button>
          <button className="l-btn l-btn-danger" onClick={() => { providerDirty.current = false; setDiscard(null); discard.run() }}>{t('discardProvider')}</button>
        </div>
      </Modal>}
      <div>
        {error && (
          <p role="alert" className="mt-2 text-danger text-meta">
            {error}
          </p>
        )}
        {!view && !error && (
          <p role="status" className="mt-2 text-fg-3">
            {t('settings.loading')}
          </p>
        )}
        {!view && error && (
          <p className="mt-2">
            <button className="l-btn px-3" onClick={() => (setError(''), void load())}>
              {t('settings.loadFailed')} · {t('desk.retry')}
            </button>
          </p>
        )}
        {view && !view.secure && <p className="mt-2 text-exploring text-meta">{t('settings.insecure')}</p>}
        {view?.errors.map((e) => (
          <p key={e} className="mt-1 text-danger text-meta">
            {e}
          </p>
        ))}

        {view && ownCount(view) > 0 && (
          <div className="mt-3 p-2.5 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04] text-meta text-fg-body flex items-center justify-between gap-3" data-testid="project-banner">
            <span>{t('settings.projectBanner', { routes: Object.keys(view.overrides ?? {}).length, providers: view.providers.filter((p) => p.scope === 'project').length })}</span>
            {confirmShared ? (
              <span className="shrink-0 flex items-center gap-1.5" role="alert" data-testid="shared-confirm" onKeyDown={onEscape(() => setConfirmShared(false))}>
                <span className="text-danger">{t('settings.useSharedAsk')}</span>
                <button
                  className="l-btn px-2 border-danger text-danger"
                  disabled={busy}
                  aria-busy={busy}
                  onClick={() => {
                    setConfirmShared(false)
                    void change(() => window.sinter.settings.useShared())
                  }}
                >
                  {t('settings.useShared')}
                </button>
                <button className="l-btn l-btn-subtle px-2" autoFocus onClick={() => setConfirmShared(false)}>
                  {t('settings.cancel')}
                </button>
              </span>
            ) : (
              <button className="l-btn px-3 shrink-0" disabled={busy} aria-busy={busy} onClick={() => setConfirmShared(true)}>
                {t('settings.useShared')}
              </button>
            )}
          </div>
        )}
        <div className="mt-3 flex gap-1 border-b border-line-subtle" role="tablist" aria-label={t('settings.title')}>
          {(['pipeline', 'general'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`settings-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onKeyDown={(e) => {
                const ids = ['pipeline', 'general'] as const
                const at = ids.indexOf(id)
                const next = e.key === 'ArrowRight' ? ids[(at + 1) % 2] : e.key === 'ArrowLeft' ? ids[(at + 1) % 2] : e.key === 'Home' ? ids[0] : e.key === 'End' ? ids[1] : undefined
                if (!next) return
                e.preventDefault()
                document.getElementById(`settings-tab-${next}`)?.focus()
                confirmProvider(() => (setEditing(null), setTab(next)))
              }}
              className="px-3 py-1.5 text-ui -mb-px border-b-2 aria-selected:border-accent aria-selected:text-fg border-transparent text-fg-2 hover:text-fg"
              onClick={() => id !== tab && confirmProvider(() => (setEditing(null), setTab(id)))}
            >
              {t(id === 'pipeline' ? 'settings.tabPipeline' : 'settings.tabGeneral')}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="settings-panel-pipeline" aria-labelledby="settings-tab-pipeline" hidden={tab !== 'pipeline'}>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-xs font-semibold text-fg-2">{t('settings.connections')}</h3>
          <span className="flex items-center gap-1.5">
            <button type="button" className="l-btn l-btn-sm" disabled={detecting} aria-busy={detecting} onClick={() => void recheck()}>
              {t('settings.redetect')}
            </button>
            {!editing && (
              <button type="button" className="l-btn l-btn-sm" onClick={() => setEditing('new')}>
                + {t('settings.add')}
              </button>
            )}
          </span>
        </div>
        <ProviderPanel full compact />
        <div className="grid grid-cols-2 max-[760px]:grid-cols-1 gap-2 mt-2" data-testid="provider-cards">
          {detected?.map((tool) => cliCard(tool))}
          {view?.providers.filter((p) => !cliIds.includes(p.id)).map((p) => {
            const h = health?.providers.find((x) => x.id === p.id)
            const dot = h?.ok === true ? 'bg-mastered' : h?.ok === false ? 'bg-danger' : 'bg-blind'
            return (
              <div key={p.id} className="p-2.5 rounded-lg border border-line-subtle flex items-start justify-between gap-3" data-testid="provider-card" onKeyDown={removing === p.id ? onEscape(() => setRemoving(null)) : undefined}>
                <div className="min-w-0">
                  <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${dot}`} />
                  <b className="text-fg">{p.id}</b>
                  {p.scope === 'project' && <span className="ml-1.5 px-1.5 rounded text-2xs bg-exploring/20 text-exploring">{t('settings.projectOnly')}</span>}{' '}
                  <span className="font-mono-num text-xs text-fg-2">{describe(p, t)}</span>
                  {failure(h)}
                  <div className="text-2xs text-fg-3" data-testid="model-count">{t('settings.modelCount', { n: p.models?.length ?? 0 })}</div>
                  {p.key === 'env' && <div className="text-xs text-fg-3">{t('settings.usingEnv', { env: p.api_key_env })}</div>}
                  {p.key === 'none' && p.type === 'api_key' && <div className="text-xs text-exploring">{t('settings.noKey')}</div>}
                  {removeNote(p)}
                </div>
                <div className="shrink-0 flex items-center gap-1">{actions(p)}</div>
              </div>
            )
          })}
        </div>
        {editing && (
          <ProviderForm
            key={editing === 'new' ? 'new' : `${editing.scope}:${editing.id}`}
            entry={editing === 'new' ? null : editing}
            secure={view?.secure ?? false}
            hasProject={view?.overrides != null}
            existing={view?.providers.map((p) => p.id) ?? []}
            dirtyRef={providerDirty}
            onCancel={() => confirmProvider(() => setEditing(null))}
            onSaved={() => {
              setEditing(null)
              void load()
              void detect()
            }}
          />
        )}

          {view && (
            <Routing
              key={`${epoch}:${root}`}
              view={view}
              detected={detected}
              run={run}
              change={change}
              busy={busy}
              register={(fn) => (flush.current = fn)}
              focusTask={focusTask}
              refreshing={refreshing}
              onRefresh={(id) => void refresh(id)}
              scope={scope}
              setScope={setScope}
              affinity={affinity}
              setAffinity={setAffinity}
              flowOpen={flowOpen}
              setFlowOpen={setFlowOpen}
            />
          )}
        </div>
        <div role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general" hidden={tab !== 'general'}>
        <h3 className="mt-5 mb-1.5 text-xs font-semibold text-fg-2">{t('settings.browser')}</h3>
        <label className="flex items-center gap-2 text-meta text-fg-2">
          {t('settings.searchEngine')}
          <select className="l-select !mt-0 !w-auto" value={engine} onChange={(e) => { setSearchEngine(e.target.value as SearchEngine); toast({ tone: 'success', title: t('engineChanged') }) }}>
            {(Object.keys(SEARCH_ENGINES) as SearchEngine[]).map((k) => (
              <option key={k} value={k}>
                {t(`settings.engine_${k}`)}
              </option>
            ))}
          </select>
        </label>
        </div>
      </div>
    </Modal>
  )
}

/** How many things this project defines for itself, on top of the shared settings. */
export const ownCount = (v: SettingsView): number => Object.keys(v.overrides ?? {}).length + v.providers.filter((p) => p.scope === 'project').length

function describe(p: ProviderEntry, t: TFunction): string {
  if (p.type === 'cli') return `${t('settings.cli')} · ${p.command}`
  const proto = p.protocol === 'anthropic' ? t('settings.protoAnthropic') : t('settings.protoOpenAI')
  const where = p.base_url ? ` · ${p.base_url}` : ''
  if (p.type === 'gateway') return `${t('settings.gateway')} · ${proto}${where}`
  return `${proto}${where}${p.keyTail ? ` · ${t('settings.saved', { tail: p.keyTail })}` : ''}`
}

/** Starting points for a new provider: they fill in the kind, the format and the address, and a name that is free. */
const PRESETS = [
  { key: 'anthropic', id: 'anthropic', type: 'api_key', protocol: 'anthropic', url: 'https://api.anthropic.com', command: '' },
  { key: 'openai', id: 'openai', type: 'api_key', protocol: 'openai_compatible', url: 'https://api.openai.com/v1', command: '' },
  { key: 'deepseek', id: 'deepseek', type: 'api_key', protocol: 'openai_compatible', url: 'https://api.deepseek.com/v1', command: '' },
  { key: 'openrouter', id: 'openrouter', type: 'api_key', protocol: 'openai_compatible', url: 'https://openrouter.ai/api/v1', command: '' },
  { key: 'local', id: 'local_gateway', type: 'gateway', protocol: 'openai_compatible', url: 'http://127.0.0.1:8080/v1', command: '' },
  { key: 'claude_cli', id: 'claude_cli', type: 'cli', protocol: 'openai_compatible', url: '', command: 'claude' }
] as const

/** `name`, or `name_2`, `name_3`… — the first one nobody has taken. */
export function freeId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base}_${n}`)) return `${base}_${n}`
}

function ProviderForm({
  dirtyRef,
  entry,
  secure,
  hasProject,
  existing,
  onCancel,
  onSaved
}: {
  dirtyRef: React.RefObject<boolean>
  entry: ProviderEntry | null
  secure: boolean
  hasProject: boolean
  existing: string[]
  onCancel: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const [id, setId] = useState(entry?.id ?? '')
  const [type, setType] = useState<'api_key' | 'gateway' | 'cli'>(entry?.type ?? 'api_key')
  const [scope, setScope] = useState<'global' | 'project'>(entry?.scope ?? 'global')
  const [protocol, setProtocol] = useState<Protocol>(entry?.protocol ?? 'openai_compatible')
  const [touched, setTouched] = useState(!!entry)
  const [url, setUrl] = useState(entry?.base_url ?? '')
  const [command, setCommand] = useState(entry?.command ?? '')
  const [key, setKey] = useState('')
  const [shown, setShown] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)
  // A test answers for the settings it was started with: editing a field while it runs makes its answer stale.
  const testSeq = useRef(0)
  const [message, setMessage] = useState('')
  const [testing, setTesting] = useState(false)
  const dropResult = () => {
    testSeq.current++
    setResult(null)
    // The test that was running no longer answers for these settings, so it no longer holds the button either.
    setTesting(false)
  }
  const [saving, setSaving] = useState(false)
  // A required box that was left empty (or a save was tried with it empty) says so right under itself.
  const [visited, setVisited] = useState({ command: false, url: false })

  useEffect(() => {
    dirtyRef.current = id !== (entry?.id ?? '') || type !== (entry?.type ?? 'api_key') || scope !== (entry?.scope ?? 'global') ||
      protocol !== (entry?.protocol ?? 'openai_compatible') || url !== (entry?.base_url ?? '') || command !== (entry?.command ?? '') || !!key
    return () => { dirtyRef.current = false }
  }, [dirtyRef, entry, id, type, scope, protocol, url, command, key])

  // A result belongs to the settings it tested: change one and the old "Connected" is gone.
  const stale = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    dropResult()
  }
  const onKey = (value: string) => {
    setKey(value)
    dropResult()
    const guess = guessProtocol(value.trim())
    if (guess && !touched) setProtocol(guess)
  }
  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setId(freeId(p.id, existing))
    setType(p.type)
    setProtocol(p.protocol)
    setTouched(true)
    setUrl(p.url)
    setCommand(p.command)
    dropResult()
  }
  const idError = !entry && (!/^[a-z][a-z0-9_]{0,31}$/.test(id) ? t('settings.idRule') : existing.includes(id) ? t('settings.idTaken') : '')
  const needsUrl = type === 'gateway'
  const blocked = !!idError || !id || (type === 'cli' && !command.trim()) || (needsUrl && !url.trim()) || (type === 'api_key' && !secure && !!key)
  const payload =
    type === 'cli'
      ? { type, id, scope, command: command.trim() }
      : type === 'gateway'
        ? { type, id, scope, protocol, base_url: url.trim() }
        : { type, id, scope, protocol, base_url: url.trim(), ...(key.trim() ? { api_key: key } : {}) }

  const test = async () => {
    setMessage('')
    setTesting(true)
    const mine = ++testSeq.current
    try {
      const outcome = await window.sinter.settings.test({ id, type: type === 'gateway' ? 'gateway' : 'api_key', protocol, base_url: url.trim(), ...(key.trim() ? { api_key: key } : {}) })
      if (mine === testSeq.current) setResult(outcome)
    } catch (e) {
      if (mine === testSeq.current) setMessage(clean(e as Error))
    } finally {
      // Only the newest test lets go: an older one finishing must not unlock the button of a newer one still running.
      if (mine === testSeq.current) setTesting(false)
    }
  }
  const save = async () => {
    setMessage('')
    setSaving(true)
    try {
      await window.sinter.settings.saveProvider(payload)
      onSaved()
    } catch (e) {
      setMessage(clean(e as Error))
      setSaving(false)
    }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); if (!blocked && !saving && !testing) void save() }} className="mt-2 p-3 rounded-lg border border-line-accent" data-testid="provider-form">
      <b className="text-fg">{entry ? t('settings.edit') : t('settings.add')}</b>
      {!entry && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t('settings.providerTemplates')}>
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className="l-pill" onClick={() => applyPreset(p)}>
              {t(`settings.preset_${p.key}`)}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block mt-2 text-xs text-fg-2">
          {t('settings.name')} *
          <input className="l-input" value={id} disabled={!!entry} aria-invalid={(!!idError && !!id) || undefined} aria-describedby={idError && id ? 'provider-id-error' : undefined} onChange={(e) => stale(setId)(e.target.value)} />
        </label>
        <label className="block mt-2 text-xs text-fg-2">
          {t('settings.type')}
          <select className="l-select" value={type} disabled={!!entry} onChange={(e) => stale(setType)(e.target.value as typeof type)}>
            <option value="api_key">{t('settings.typeApi')}</option>
            <option value="gateway">{t('settings.typeGateway')}</option>
            <option value="cli">{t('settings.typeCli')}</option>
          </select>
        </label>
      </div>
      {idError && id && <p id="provider-id-error" role="alert" className="m-0 mt-1 text-xs text-danger">{idError}</p>}
      {hasProject && !entry && (
        <label className="block mt-2 text-xs text-fg-2">
          {t('settings.scope')}
          <select className="l-select" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="global">{t('settings.scopeShared')}</option>
            <option value="project">{t('settings.scopeProject')}</option>
          </select>
        </label>
      )}
      {type === 'cli' ? (
        <>
          <label className="block mt-2 text-xs text-fg-2">
            {t('settings.command')} *
            <input className="l-input" value={command} placeholder="claude" spellCheck={false} aria-invalid={(visited.command && !command.trim()) || undefined} onBlur={() => setVisited((v) => ({ ...v, command: true }))} onChange={(e) => stale(setCommand)(e.target.value)} />
            {visited.command && !command.trim() && <span className="block mt-0.5 text-xs text-danger" role="alert">{t('settings.commandRequired')}</span>}
          </label>
          <p className="m-0 mt-1 text-xs text-fg-3">{t('settings.commandHint')}</p>
        </>
      ) : (
        <>
          <label className="block mt-2 text-xs text-fg-2">
            {t('settings.format')}
            <select
              className="l-select"
              value={protocol}
              onChange={(e) => {
                setTouched(true)
                stale(setProtocol)(e.target.value as Protocol)
              }}
            >
              <option value="openai_compatible">{t('settings.protoOpenAI')}</option>
              <option value="anthropic">{t('settings.protoAnthropic')}</option>
            </select>
          </label>
          <label className="block mt-2 text-xs text-fg-2">
            {t('settings.url')}
            {needsUrl ? ' *' : ''}
            <input
              className="l-input"
              value={url}
              placeholder={type === 'gateway' ? 'http://127.0.0.1:8080/v1' : protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'}
              aria-invalid={(needsUrl && visited.url && !url.trim()) || undefined}
              onBlur={() => setVisited((v) => ({ ...v, url: true }))}
              onChange={(e) => stale(setUrl)(e.target.value)}
            />
            {needsUrl && visited.url && !url.trim() && <span className="block mt-0.5 text-xs text-danger" role="alert">{t('settings.urlRequired')}</span>}
          </label>
          <p className="m-0 mt-1 text-xs text-fg-3">{type === 'gateway' ? t('settings.gatewayHint') : t('settings.urlHint')}</p>
        </>
      )}
      {type === 'api_key' && (
        <>
          <label className="block mt-2 text-xs text-fg-2">
            {t('settings.key')}
            <span className="flex gap-1.5">
              <input
                className="l-input flex-1"
                type={shown ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={key}
                disabled={!secure}
                placeholder={entry?.keyTail ? t('settings.replaceKey') : ''}
                onChange={(e) => onKey(e.target.value)}
              />
              <button type="button" className="l-btn px-2" onClick={() => setShown((s) => !s)}>
                {shown ? t('settings.hide') : t('settings.show')}
              </button>
            </span>
          </label>
          {!touched && key.trim().startsWith('sk-ant-') && <p className="m-0 mt-1 text-xs text-fg-3">{t('settings.detected')}</p>}
        </>
      )}
      <p className="m-0 mt-1.5 text-2xs text-fg-3">{t('settings.requiredNote')}</p>
      <p role="status" className={`m-0 mt-1.5 text-xs ${result?.ok ? 'text-mastered' : 'text-danger'}`}>
        {result && (result.ok ? t('settings.connected', { detail: result.detail }) : result.problem ? healthProblemText(t, result.problem) : result.detail)}
        {message}
      </p>
      <div className="flex justify-end gap-2 mt-3">
        <button type="button" className="l-btn l-btn-subtle px-3" onClick={onCancel}>
          {t('settings.cancel')}
        </button>
        {type !== 'cli' && (
          <button type="button" className="l-btn px-3" disabled={blocked || testing || saving} aria-busy={testing} onClick={() => void test()}>
            {testing ? t('settings.testing') : t('settings.test')}
          </button>
        )}
        <button className="l-btn l-btn-primary px-3" disabled={blocked || saving || testing} aria-busy={saving} type="submit">
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
      </div>
    </form>
  )
}

type Edits = Record<string, { model?: string; family?: string }>

/** The tasks a single main model covers when nothing is routed yet: the ones every project needs (the rigor check's two stay for the person to choose). */
const MAIN_TASKS: TaskType[] = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision']

interface RoutingProps {
  view: SettingsView
  detected: DetectedCli[] | null
  run: (job: () => Promise<unknown>) => Promise<boolean>
  change: (job: () => Promise<unknown>) => Promise<void>
  busy: boolean
  register: (flush: () => Promise<void>) => void
  focusTask: string | null
  refreshing: ReadonlySet<string>
  onRefresh: (id: string) => void
  scope: 'global' | 'project'
  setScope: (scope: 'global' | 'project') => void
  affinity: boolean
  setAffinity: (on: boolean) => void
  flowOpen: boolean
  setFlowOpen: (open: boolean) => void
}

function Routing({ view, detected, run, change, busy, register, focusTask, refreshing, onRefresh, scope, setScope, affinity, setAffinity, flowOpen, setFlowOpen }: RoutingProps) {
  const { t } = useTranslation()
  const ids = view.providers.map((p) => p.id)
  // The project view only exists while the project has overrides to show.
  const shown = view.overrides ? scope : 'global'
  const [selected, setSelected] = useState<TaskType | null>((focusTask as TaskType | null) ?? null)
  const [stats, setStats] = useState<CacheStats | null>(null)
  const [running, setRunning] = useState<ReadonlySet<TaskType>>(new Set())
  const root = useRef<HTMLDivElement>(null)
  const ask = useSettingsDialog((s) => s.ask)
  // What is typed but not yet saved, keyed by scope and task; committed on Enter, on leaving the box, and when the dialog closes.
  const edits = useRef<Edits>({})
  const [pending, setPending] = useState<Record<string, RouteEntry>>({})
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const clearPending = (key: string) => (setMissing(prev => { const next = new Set(prev); next.delete(key); return next }), setPending(prev => {
    const next = { ...prev }
    delete next[key]
    return next
  }))
  const stored = (sc: 'global' | 'project', task: TaskType) => (sc === 'global' ? view.routing : (view.overrides ?? {}))[task]
  // R-PROV-19: a route that was written says so beside its node for a moment.
  const [saved, setSaved] = useState<string | null>(null)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (savedTimer.current && clearTimeout(savedTimer.current)), [])

  // A task named by the error that sent the person here is opened and scrolled into view.
  const [seenAsk, setSeenAsk] = useState(ask)
  if (ask !== seenAsk) {
    setSeenAsk(ask)
    if (focusTask) setSelected(focusTask as TaskType)
  }
  useEffect(() => {
    if (focusTask) root.current?.querySelector('[data-lit="true"]')?.scrollIntoView?.({ block: 'center' })
  }, [focusTask, ask])

  // R-PROV-24: the numbers on the nodes follow the work; a burst of events is read once.
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = () => void window.sinter.cacheStats().then((s) => live && setStats(s), () => {})
    const soon = () => {
      if (timer) return
      timer = setTimeout(() => ((timer = null), load()), 1500)
    }
    load()
    const lit = new Map<TaskType, ReturnType<typeof setTimeout>>()
    const flash = (tasks: TaskType[]) => {
      setRunning((prev) => new Set([...prev, ...tasks]))
      for (const task of tasks) {
        clearTimeout(lit.get(task))
        lit.set(task, setTimeout(() => live && setRunning((prev) => (new Set([...prev].filter((x) => x !== task)))), 2500))
      }
    }
    const offs = [
      window.sinter.on('session:changed', () => (flash(['chat_primary']), soon())),
      window.sinter.on('compiler:changed', () => (flash(['wiki_compiler']), soon())),
      window.sinter.on('ingest:changed', () => (flash(['raw_router', 'pdf_vision']), soon()))
    ]
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      lit.forEach(clearTimeout)
      offs.forEach((off) => off())
    }
  }, [])

  const set = (task: TaskType, sc: 'global' | 'project', route: RouteEntry | null) =>
    run(() => window.sinter.settings.setRoute({ task, scope: sc, route })).then((ok) => {
      if (!ok) return false
      clearPending(`${sc}|${task}`)
      setSaved(`${sc}|${task}`)
      if (savedTimer.current) clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setSaved(null), 1500)
      return true
    })
  const commit = async (sc: 'global' | 'project', task: TaskType) => {
    const key = `${sc}|${task}`
    const edit = edits.current[key]
    const route = pending[key] ?? stored(sc, task)
    // A provider of another kind was chosen and no model was given yet: say so beside the node instead of leaving it unsaved without a word.
    const lacks = () => (setMissing(prev => new Set(prev).add(key)), setSelected(task), setScope(sc), setFlowOpen(true), 'missing' as const)
    if (route && !route.model && !edit?.model?.trim()) return lacks()
    if (!edit || !route) return void delete edits.current[key]
    const model = edit.model?.trim() || route.model
    const family = (edit.family ?? route.family ?? '').trim()
    // The typed family waits with the node until a model is given: it is only let go once the route can be saved.
    if (!model) return lacks()
    if (model === route.model && family === (route.family ?? '')) return void delete edits.current[key]
    // The typed text is let go only once it was written; a failed save keeps it for another try, and text typed meanwhile is not dropped.
    if (await set(task, sc, { provider: route.provider, model, ...(family ? { family } : {}) })) {
      if (edits.current[key] === edit) delete edits.current[key]
      return
    }
    return 'failed' as const
  }
  useEffect(() => {
    register(async () => {
      let blocked = false
      let failed = false
      // A provider picked with no model typed yet has no edit, but is just as unfinished.
      for (const key of new Set([...Object.keys(edits.current), ...Object.keys(pending)])) {
        const [sc, task] = key.split('|') as ['global' | 'project', TaskType]
        const outcome = await commit(sc, task)
        if (outcome === 'missing') blocked = true
        if (outcome === 'failed') failed = true
      }
      // A route that still has no model is not saved; the dialog stays open on it instead of closing over a node that was never written.
      if (blocked) throw new Error(MODEL_REQUIRED)
      if (failed) throw new Error(SAVE_FAILED)
    })
  })

  const entries: Partial<Record<TaskType, RouteEntry>> = Object.fromEntries(view.tasks.map((task) => [task, pending[`${shown}|${task}`] ?? stored(shown, task)]).filter(([, r]) => r))
  const open = selected && view.tasks.includes(selected) ? selected : null
  const key = open ? `${shown}|${open}` : ''
  const route = open ? entries[open] : undefined

  const pick = (task: TaskType, next: RouteEntry | null, previous: RouteEntry | undefined, row: HTMLElement | null) => {
    const k = `${shown}|${task}`
    delete edits.current[k]
    if (!next) return void set(task, shown, null)
    const from = view.providers.find((p) => p.id === previous?.provider)
    const to = view.providers.find((p) => p.id === next.provider)
    // R-PROV-21: the model only carries over to a provider of the same kind, format and command-line dialect.
    if (!previous || !from || !to || from.type !== to.type || from.protocol !== to.protocol || from.dialect !== to.dialect || !previous.model) {
      setPending((prev) => ({ ...prev, [k]: next }))
      requestAnimationFrame(() => row?.querySelector<HTMLInputElement>('[data-model-of]')?.focus())
    } else void set(task, shown, { ...previous, provider: next.provider })
  }

  // R-PROV-24: presets only rearrange routes the person already has; no model name is made up.
  const effective = (task: TaskType) => entries[task] ?? (shown === 'project' ? view.routing[task] : undefined)
  // One change at a time, like removing a provider: what is typed is saved first, a failure half-way reloads what was written, and a success starts the routes afresh.
  const applyAll = async (tasks: TaskType[], source: RouteEntry | undefined, title: string | null) => {
    if (!source || busy) return
    let done = false
    await change(async () => {
      for (const task of tasks) await window.sinter.settings.setRoute({ task, scope: shown, route: source })
      done = true
    })
    if (done && title) toast({ tone: 'success', title })
  }
  const tiered = () => {
    const light = LIGHT_TASKS.filter((x) => view.tasks.includes(x))
    return applyAll(light, light.map(effective).find(Boolean) ?? effective('chat_primary'), t('settings.presetTieredDone'))
  }
  const unified = () => applyAll(view.tasks.filter((x) => x !== 'chat_primary'), effective('chat_primary'), t('settings.presetUnifiedDone'))
  const canPreset = !!effective('chat_primary') || LIGHT_TASKS.some((x) => effective(x))
  // R-PROV-28: "single" is when every routed task goes through the main model; the picker then moves them all, otherwise it moves the main model alone.
  const main = effective('chat_primary')
  const routed = view.tasks.filter((x) => effective(x))
  const single = !!main && routed.every((x) => effective(x)?.provider === main.provider && effective(x)?.model === main.model)
  const groups = modelGroups(view, detected, main)
  const pickMain = (provider: string, model: string) => {
    const next: RouteEntry = { provider, model }
    const tasks = single || !main ? [...new Set([...MAIN_TASKS.filter((x) => view.tasks.includes(x)), ...routed])] : (['chat_primary'] as TaskType[])
    void applyAll(tasks, next, null)
  }
  const cancelNode = () => {
    if (!open) return
    delete edits.current[key]
    clearPending(key)
    setSelected(null)
  }
  const followMain = () => {
    if (!open || !main || open === 'chat_primary') return
    delete edits.current[key]
    void set(open, shown, { provider: main.provider, model: main.model, ...(route?.family ? { family: route.family } : {}) }).then((ok) => ok && setSelected(null))
  }

  return (
    <div ref={root}>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="m-0 text-xs font-semibold text-fg-2">{t('settings.mainModel')}</h3>
          {view.overrides && (
            <span className="inline-flex rounded-lg border border-line-subtle p-0.5" role="group" aria-label={t('settings.scopeSwitch')}>
              {(['global', 'project'] as const).map((sc) => (
                <button key={sc} type="button" className="l-pill" aria-pressed={shown === sc} onClick={() => setScope(sc)}>
                  {t(sc === 'global' ? 'settings.scopeGlobal' : 'settings.scopeThisProject')}
                </button>
              ))}
            </span>
          )}
        </div>
      </div>
      {shown === 'project' && <p className="m-0 mt-1 text-meta text-fg-3">{t('settings.projectNote')}</p>}
      <div className="mt-1.5">
        <ModelPicker groups={groups} value={main} ariaLabel={t('settings.mainModel')} disabled={busy} onPick={pickMain} />
        <p className="m-0 mt-1 text-2xs text-fg-3">{t('settings.pickHint')}</p>
      </div>
      <div className="mt-2 grid grid-cols-2 max-[760px]:grid-cols-1 gap-2" role="group" aria-label={t('settings.presets')}>
        <button type="button" className={`text-left rounded-lg border p-2.5 ${single ? 'border-line-accent bg-accent/10' : 'border-line-subtle hover:border-line-accent'}`} aria-pressed={single} disabled={!effective('chat_primary') || busy || single} onClick={() => void unified()}>
          <b className="block text-fg text-ui">{t('settings.presetUnified')}</b>
          <span className="text-xs text-fg-2">{stats?.summary.hitRate != null ? t('settings.presetUnifiedRate', { rate: Math.round(Math.min(1, stats.summary.hitRate) * 100) }) : t('settings.presetUnifiedHint')}</span>
        </button>
        <button type="button" className={`text-left rounded-lg border p-2.5 ${!single && main ? 'border-line-accent bg-accent/10' : 'border-line-subtle hover:border-line-accent'}`} aria-pressed={!single && !!main} disabled={!canPreset || busy} onClick={() => void tiered()}>
          <b className="block text-fg text-ui">{t('settings.presetTiered')}</b>
          <span className="text-xs text-fg-2">{t('settings.presetTieredHint')}</span>
        </button>
      </div>
      <div className="mt-3 rounded-lg border border-line-subtle">
        <button type="button" className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-ui text-fg" aria-expanded={flowOpen} aria-controls="settings-flow" onClick={() => setFlowOpen(!flowOpen)}>
          <span>{t('settings.advancedFlow', { mode: t(single ? 'settings.modeSingle' : 'settings.modeTiered') })}</span>
          <span aria-hidden="true" className="text-fg-3">{flowOpen ? '▾' : '▸'}</span>
        </button>
        {flowOpen && (
          <div id="settings-flow" className="relative p-2 border-t border-line-subtle">
            <div className="flex justify-end">
              <button type="button" className="l-pill" aria-pressed={affinity} onClick={() => setAffinity(!affinity)}>{t('settings.affinity')}</button>
            </div>
            <ModelFlowGraph view={view} scope={shown} entries={entries} selected={open} lit={focusTask} running={running} affinity={affinity} stats={stats} onSelect={(task) => setSelected(task)} />
            {open && (
              <NodeConfigPopover
                key={`${shown}|${open}`}
                task={open}
                scope={shown}
                route={route}
                inherited={view.routing[open]}
                missing={missing.has(key)}
                saved={saved === key}
                refreshing={!!route && refreshing.has(route.provider)}
                choices={ids}
                options={suggestions(view, route?.provider)}
                canFollow={!!main && open !== 'chat_primary'}
                onProvider={(next, previous, row) => pick(open, next, previous, row)}
                onEdit={(edit) => (edits.current[key] = { ...edits.current[key], ...edit })}
                onCommit={() => void commit(shown, open)}
                onRefresh={() => route && onRefresh(route.provider)}
                onFollow={followMain}
                onCancel={cancelNode}
                onClose={() => void commit(shown, open).then((r) => r !== 'missing' && setSelected(null))}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** What to offer for a route through `provider`: what is already used with it, then the models its own CLI lists (read in the main process). Nothing is made up. */
export function suggestions(view: SettingsView, providerId?: string): string[] {
  const provider = view.providers.find((p) => p.id === providerId)
  const used = [...Object.values(view.routing), ...Object.values(view.overrides ?? {})].filter((r) => !providerId || r.provider === providerId).map((r) => r.model).filter(Boolean)
  return [...new Set([...used, ...(provider?.models ?? [])])]
}

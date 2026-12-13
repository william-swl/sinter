import { useCallback, useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { Protocol, ProviderEntry, RouteEntry, SettingsView, TestResult } from '../../shared/settings'
import type { TaskType } from '../../shared/schema'
import { useSettingsDialog } from '../store/settings'
import { useWorkspace } from '../store/workspace'
import { healthProblemText } from '../workspace/problems'

/** R-PROV-17 / R-PROV-18: providers, API keys and routing (prototype `settings-providers`). */
export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open)
  return open ? <Dialog /> : null
}

/** `sk-ant-…` keys are Anthropic's; everything else is assumed OpenAI-compatible. */
export const guessProtocol = (key: string): Protocol | null => (key.startsWith('sk-ant-') ? 'anthropic' : key.length >= 3 ? 'openai_compatible' : null)

function Dialog() {
  const { t } = useTranslation()
  const hide = useSettingsDialog((s) => s.hide)
  const health = useWorkspace((s) => s.providers)
  const [view, setView] = useState<SettingsView | null>(null)
  const [editing, setEditing] = useState<ProviderEntry | 'new' | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => window.sinter.settings.get().then(setView, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && hide()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [hide])

  const run = async (job: () => Promise<unknown>) => {
    setError('')
    try {
      await job()
      await load()
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--backdrop)]" onMouseDown={(e) => e.target === e.currentTarget && hide()}>
      <section role="dialog" aria-label={t('settings.title')} className="w-[680px] max-w-[94vw] max-h-[88vh] overflow-auto rounded-xl border border-line soft-modal p-4 text-ui">
        <div className="flex justify-between items-start">
          <div>
            <h2 className="m-0 text-[15px] font-semibold text-fg">{t('settings.title')}</h2>
            <p className="m-0 text-meta text-fg-3">
              {t('settings.tab')} · {t('settings.keysNote')}
            </p>
          </div>
          <button className="l-btn" aria-label={t('desk.close')} onClick={hide}>
            ×
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-danger text-meta">
            {error}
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
            <button className="l-btn px-3 shrink-0" onClick={() => void run(() => window.sinter.settings.useShared())}>
              {t('settings.useShared')}
            </button>
          </div>
        )}
        <h3 className="mt-4 mb-1.5 text-xs font-semibold text-fg-2">{t('settings.providers')}</h3>
        {view?.providers.map((p) => {
          const h = health?.providers.find((x) => x.id === p.id)
          const dot = h?.ok === true ? 'bg-mastered' : h?.ok === false ? 'bg-danger' : 'bg-blind'
          return (
            <div key={p.id} className="mt-1.5 p-2.5 rounded-lg border border-line-subtle flex items-start justify-between gap-3" data-testid="provider-card">
              <div className="min-w-0">
                <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${dot}`} />
                <b className="text-fg">{p.id}</b>
                {p.scope === 'project' && <span className="ml-1.5 px-1.5 rounded text-2xs bg-exploring/20 text-exploring">{t('settings.projectOnly')}</span>}{' '}
                <span className="font-mono-num text-xs text-fg-2">{describe(p, t)}</span>
                {h?.ok === false && h.problem && <div className="text-xs text-danger">{healthProblemText(t, h.problem)}</div>}
                {p.key === 'env' && <div className="text-xs text-fg-3">{t('settings.usingEnv', { env: p.api_key_env })}</div>}
                {p.key === 'none' && p.type === 'api_key' && <div className="text-xs text-exploring">{t('settings.noKey')}</div>}
              </div>
              <div className="shrink-0 flex">
                {p.type !== 'cli' && p.scope === 'global' && (
                  <button className="l-btn l-btn-subtle px-2" onClick={() => setEditing(p)}>
                    {t('settings.edit')}
                  </button>
                )}
                <button className="l-btn l-btn-subtle px-2" onClick={() => void run(() => window.sinter.settings.removeProvider(p.id))}>
                  {t('settings.remove')}
                </button>
              </div>
            </div>
          )
        })}
        {editing ? (
          <ProviderForm
            key={editing === 'new' ? 'new' : editing.id}
            entry={editing === 'new' ? null : editing}
            secure={view?.secure ?? false}
            existing={view?.providers.map((p) => p.id) ?? []}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null)
              void load()
            }}
          />
        ) : (
          <button className="l-btn mt-2 px-3" onClick={() => setEditing('new')}>
            + {t('settings.add')}
          </button>
        )}

        {view && <Routing view={view} run={run} />}
      </section>
    </div>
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

function ProviderForm({ entry, secure, existing, onCancel, onSaved }: { entry: ProviderEntry | null; secure: boolean; existing: string[]; onCancel: () => void; onSaved: () => void }) {
  const { t } = useTranslation()
  const [id, setId] = useState(entry?.id ?? '')
  const [protocol, setProtocol] = useState<Protocol>(entry?.protocol ?? 'openai_compatible')
  const [touched, setTouched] = useState(!!entry)
  const [url, setUrl] = useState(entry?.base_url ?? '')
  const [key, setKey] = useState('')
  const [shown, setShown] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)
  const [message, setMessage] = useState('')
  const gateway = entry?.type === 'gateway'

  const onKey = (value: string) => {
    setKey(value)
    const guess = guessProtocol(value.trim())
    if (guess && !touched) setProtocol(guess)
  }
  const idError = !entry && (!/^[a-z][a-z0-9_]{0,31}$/.test(id) ? t('settings.idRule') : existing.includes(id) ? t('settings.idTaken') : '')
  const input = { id, protocol, base_url: url.trim(), ...(key.trim() ? { api_key: key } : {}) }

  return (
    <div className="mt-2 p-3 rounded-lg border border-line-accent" data-testid="provider-form">
      <b className="text-fg">{entry ? t('settings.edit') : t('settings.add')}</b>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block mt-2 text-xs text-fg-2">
          {t('settings.name')}
          <input className="settings-input" value={id} disabled={!!entry} onChange={(e) => setId(e.target.value)} />
        </label>
        <label className="block mt-2 text-xs text-fg-2">
          {t('settings.format')}
          <select
            className="settings-input"
            value={protocol}
            onChange={(e) => {
              setTouched(true)
              setProtocol(e.target.value as Protocol)
            }}
          >
            <option value="openai_compatible">{t('settings.protoOpenAI')}</option>
            <option value="anthropic">{t('settings.protoAnthropic')}</option>
          </select>
        </label>
      </div>
      {idError && id && <p className="m-0 mt-1 text-xs text-danger">{idError}</p>}
      <label className="block mt-2 text-xs text-fg-2">
        {t('settings.url')}
        <input className="settings-input" value={url} placeholder={protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <p className="m-0 mt-1 text-xs text-fg-3">{t('settings.urlHint')}</p>
      {!gateway && (
        <>
          <label className="block mt-2 text-xs text-fg-2">
            {t('settings.key')}
            <span className="flex gap-1.5">
              <input
                className="settings-input flex-1"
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
      <p role="status" className={`m-0 mt-1.5 text-xs ${result?.ok ? 'text-mastered' : 'text-danger'}`}>
        {result && (result.ok ? t('settings.connected', { detail: result.detail }) : result.problem ? healthProblemText(t, result.problem) : result.detail)}
        {message}
      </p>
      <div className="flex justify-end gap-2 mt-3">
        <button className="l-btn l-btn-subtle px-3" onClick={onCancel}>
          {t('settings.cancel')}
        </button>
        <button
          className="l-btn px-3"
          disabled={!!idError || !id}
          onClick={() => {
            setMessage('')
            void window.sinter.settings.test(input).then(setResult, (e: Error) => setMessage(e.message))
          }}
        >
          {t('settings.test')}
        </button>
        <button
          className="l-btn px-3 bg-accent text-on-accent"
          disabled={!!idError || !id || (!gateway && !secure && !!key)}
          onClick={() =>
            void window.sinter.settings.saveProvider({ ...input, type: gateway ? 'gateway' : 'api_key' }).then(onSaved, (e: Error) => setMessage(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
          }
        >
          {t('settings.save')}
        </button>
      </div>
    </div>
  )
}

function Routing({ view, run }: { view: SettingsView; run: (job: () => Promise<unknown>) => Promise<void> }) {
  const { t } = useTranslation()
  const ids = view.providers.map((p) => p.id)
  const set = (task: TaskType, scope: 'global' | 'project', route: RouteEntry | null) => run(() => window.sinter.settings.setRoute({ task, scope, route }))
  return (
    <>
      <h3 className="mt-4 mb-1 text-xs font-semibold text-fg-2">{t('settings.route')}</h3>
      <RouteTable
        view={view}
        entries={view.routing}
        choices={ids}
        onChange={(task, route) => void set(task, 'global', route)}
        label={t('settings.prov')}
      />
      {view.overrides && (
        <>
          <h3 className="mt-4 mb-1 text-xs font-semibold text-fg-2">{t('settings.projectRoute')}</h3>
          <p className="m-0 text-meta text-fg-3">{t('settings.projectNote')}</p>
          <RouteTable view={view} entries={view.overrides} choices={ids} onChange={(task, route) => void set(task, 'project', route)} label={t('settings.prov')} allowDefault />
        </>
      )}
    </>
  )
}

function RouteTable({
  view,
  entries,
  choices,
  onChange,
  label,
  allowDefault
}: {
  view: SettingsView
  entries: Partial<Record<TaskType, RouteEntry>>
  choices: string[]
  onChange: (task: TaskType, route: RouteEntry | null) => void
  label: string
  allowDefault?: boolean
}) {
  const { t } = useTranslation()
  return (
    <table className="w-full border-collapse mt-1">
      <thead>
        <tr className="text-xs text-fg-3 text-left">
          <th className="py-1 font-medium">{t('settings.task')}</th>
          <th className="py-1 font-medium">{label}</th>
          <th className="py-1 font-medium">{t('settings.model')}</th>
        </tr>
      </thead>
      <tbody>
        {view.tasks.map((task) => {
          const route = entries[task]
          return (
            <tr key={task} className="border-t border-line-subtle">
              <td className="py-1 font-mono-num text-xs">{task}</td>
              <td className="py-1 pr-2">
                <select
                  className="settings-input !mt-0"
                  aria-label={`${task} ${label}`}
                  value={route?.provider ?? ''}
                  onChange={(e) => {
                    const provider = e.target.value
                    if (!provider) return onChange(task, null)
                    onChange(task, { provider, model: route?.model ?? view.routing[task]?.model ?? '', ...(route?.family ? { family: route.family } : {}) })
                  }}
                >
                  <option value="">{allowDefault ? t('settings.useDefault') : '—'}</option>
                  {choices.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </td>
              <td className="py-1">
                {route ? (
                  <input
                    className="settings-input !mt-0"
                    aria-label={`${task} ${t('settings.model')}`}
                    defaultValue={route.model}
                    onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== route.model && onChange(task, { ...route, model: e.target.value.trim() })}
                  />
                ) : (
                  <span className="text-fg-3">—</span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

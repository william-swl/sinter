import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DetectedCli, RouteEntry, SettingsView } from '../../shared/settings'
import type { TaskType } from '../../shared/schema'

export interface PickGroup {
  provider: string
  label: string
  models: { id: string; isDefault?: boolean }[]
}

/**
 * R-PROV-28: every provider with the models it offers, as one grouped list. A command-line tool offers what it was found to list (its own default marked);
 * a service offers the list kept for it. The model a route already uses is always there, listed or not.
 */
export function modelGroups(view: SettingsView, detected: DetectedCli[] | null, current?: RouteEntry): PickGroup[] {
  return view.providers.map((p) => {
    const found = p.type === 'cli' ? detected?.find((d) => d.id === p.id || (d.dialect === p.dialect && d.installed)) : undefined
    const models = found && found.models.length ? [...found.models] : (p.models ?? []).map((id) => ({ id }))
    if (current?.provider === p.id && current.model && !models.some((m) => m.id === current.model)) models.unshift({ id: current.model })
    const label = p.type === 'cli' ? (p.dialect === 'codex' ? 'Codex CLI' : 'Claude CLI') : p.id
    return { provider: p.id, label: p.scope === 'project' ? `${label} · ${p.id}` : p.type === 'cli' && p.id !== 'claude_cli' && p.id !== 'codex_cli' ? `${label} · ${p.id}` : label, models }
  })
}

/**
 * R-PROV-28: one grouped, searchable list; choosing an entry is the whole change (provider and model together), there is no second step.
 * `up` opens the list above the button (for the status bar).
 */
export function ModelPicker({
  groups,
  value,
  ariaLabel,
  disabled,
  up,
  compact,
  onPick
}: {
  groups: PickGroup[]
  value: RouteEntry | undefined
  ariaLabel: string
  disabled?: boolean
  up?: boolean
  /** The small, pill-shaped button of the status bar. */
  compact?: boolean
  onPick: (provider: string, model: string) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [needle, setNeedle] = useState('')
  const [at, setAt] = useState(-1)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const q = needle.trim().toLowerCase()
  const flat = useMemo(
    () => groups.flatMap((g) => g.models.filter((m) => !q || m.id.toLowerCase().includes(q) || g.label.toLowerCase().includes(q)).map((m) => ({ g, m }))),
    [groups, q]
  )
  const close = () => (setOpen(false), setNeedle(''), setAt(-1))
  useEffect(() => {
    if (open) search.current?.focus()
  }, [open])
  useEffect(() => {
    if (open && at >= 0) document.getElementById(`${id}-${at}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, at, id])
  const pick = (provider: string, model: string) => {
    close()
    onPick(provider, model)
  }
  const label = groups.find((g) => g.provider === value?.provider)?.label ?? value?.provider
  return (
    <div ref={root} className={`relative inline-block max-w-full ${compact ? '' : 'min-w-[260px]'}`} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close() }}>
      <button
        type="button"
        className={compact ? 'px-2 rounded-full border border-line-subtle text-xs font-mono-num text-fg-2 hover:text-fg max-w-[260px] truncate align-middle' : 'l-select !mt-0 w-full text-left font-mono-num truncate'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); close() } }}
      >
        {value ? `${label} · ${value.model || t('chooseModel')}` : t('settings.pickModel')}
      </button>
      {open && (
        <div className={`absolute z-30 ${compact ? 'right-0' : 'left-0'} w-[340px] max-w-[88vw] rounded-lg border border-line-subtle bg-elevated shadow-lg p-1 ${up ? 'bottom-full mb-1' : 'top-full mt-1'}`} onMouseDown={(e) => { if (e.target !== search.current) e.preventDefault() }}>
          <input
            ref={search}
            className="l-input !mt-0 mb-1"
            role="combobox"
            aria-expanded
            aria-controls={`${id}-list`}
            aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
            aria-label={t('settings.searchModels')}
            placeholder={t('settings.searchModels')}
            autoComplete="off"
            spellCheck={false}
            value={needle}
            onChange={(e) => { setNeedle(e.target.value); setAt(-1) }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!flat.length) return
                setAt((a) => (e.key === 'ArrowDown' ? (a + 1) % flat.length : a <= 0 ? flat.length - 1 : a - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const hit = flat[at] ?? (flat.length === 1 ? flat[0] : undefined)
                if (hit) pick(hit.g.provider, hit.m.id)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                close()
                root.current?.querySelector('button')?.focus()
              }
            }}
          />
          <ul id={`${id}-list`} role="listbox" aria-label={ariaLabel} className="max-h-64 overflow-auto m-0 p-0 list-none">
            {flat.length === 0 && <li className="px-2 py-1 text-xs text-fg-3">{t('settings.modelNoMatch')}</li>}
            {flat.map(({ g, m }, i) => (
              <li key={`${g.provider}|${m.id}`} role="presentation">
                {(i === 0 || flat[i - 1]!.g.provider !== g.provider) && <div className="px-2 pt-1.5 pb-0.5 text-2xs uppercase tracking-wide text-fg-3">{g.label}</div>}
                <div
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={value?.provider === g.provider && value.model === m.id}
                  data-active={i === at || undefined}
                  className="px-2 py-1 rounded text-xs font-mono-num cursor-pointer text-fg-body flex items-center justify-between gap-2 hover:bg-accent/10 data-[active]:bg-accent/15 aria-selected:bg-accent/15"
                  onClick={() => pick(g.provider, m.id)}
                >
                  <span className="truncate">{m.id}</span>
                  {m.isDefault && <span className="text-2xs text-accent-soft shrink-0">{t('settings.cliDefault')}</span>}
                </div>
              </li>
            ))}
          </ul>
          {groups.every((g) => g.models.length === 0) && <p className="m-0 px-2 py-1 text-xs text-fg-3">{t('settings.modelEmptyList')}</p>}
        </div>
      )}
    </div>
  )
}

/**
 * R-PROV-28: the tasks one pick of the main model moves. When every routed task already goes through the main model (single-model mode), or nothing is routed yet, it is all of them
 * (with nothing routed, the six every project needs; the rigor check's two stay for the person to choose); otherwise only the main task.
 */
export function pickedTasks(tasks: readonly TaskType[], effective: (task: TaskType) => RouteEntry | undefined): { single: boolean; tasks: TaskType[] } {
  const main = effective('chat_primary')
  const routed = tasks.filter((x) => effective(x))
  const single = !!main && routed.every((x) => effective(x)?.provider === main.provider && effective(x)?.model === main.model)
  if (!single && main) return { single, tasks: ['chat_primary'] }
  return { single, tasks: [...new Set([...MAIN_TASKS.filter((x) => tasks.includes(x)), ...routed])] }
}

const MAIN_TASKS: TaskType[] = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision']

import { useTranslation } from 'react-i18next'
import type { RouteEntry } from '../../shared/settings'
import type { TaskType } from '../../shared/schema'
import { ModelCombobox } from '../ui/ModelCombobox'

/** Task nodes whose route may declare a model family: the rigor check compares these two (R-AUD-06). */
const FAMILY_TASKS: TaskType[] = ['wiki_compiler', 'adversarial_auditor']
const FAMILIES = ['claude', 'gpt', 'gemini', 'deepseek', 'qwen', 'llama', 'mistral']

/** R-PROV-24: the settings of one node of the pipeline graph, shown beside it. */
export function NodeConfigPopover({
  task,
  scope,
  route,
  inherited,
  missing,
  saved,
  refreshing,
  choices,
  options,
  canFollow,
  onProvider,
  onEdit,
  onCommit,
  onRefresh,
  onFollow,
  onCancel,
  onClose
}: {
  task: TaskType
  scope: 'global' | 'project'
  route: RouteEntry | undefined
  inherited: RouteEntry | undefined
  missing: boolean
  saved: boolean
  refreshing: boolean
  choices: string[]
  options: string[]
  /** The main model exists and this is not the main task itself. */
  canFollow: boolean
  onProvider: (route: RouteEntry | null, previous: RouteEntry | undefined, row: HTMLElement | null) => void
  onEdit: (edit: { model?: string; family?: string }) => void
  onCommit: () => void
  onRefresh: () => void
  /** Route this task through the main model. */
  onFollow: () => void
  /** Leave without saving what was typed here. */
  onCancel: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const name = t(`settings.taskInfo.${task}.name`)
  const project = scope === 'project'
  return (
    <section role="group" aria-label={name} data-testid="node-config" className="absolute right-3 top-12 z-20 w-[340px] max-w-[92%] p-3 rounded-lg border border-line-accent bg-elevated shadow-lg">
      <div className="flex items-start justify-between gap-3">
        <div>
          <b className="text-fg">{name}</b>
          <div className="text-2xs text-fg-3">{t(`settings.taskInfo.${task}.desc`)}</div>
          {saved && <div className="text-2xs text-mastered" role="status">{t('settings.routeSaved')}</div>}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2.5 mt-2" data-row>
        <label className="block text-xs text-fg-2">
          {t('settings.prov')}
          <select
            className="l-select"
            aria-label={`${name} · ${t('settings.prov')}`}
            value={route?.provider ?? ''}
            onChange={(e) => {
              const provider = e.target.value
              onProvider(provider ? { provider, model: '' } : null, route ?? inherited, e.currentTarget.closest('[data-row]'))
            }}
          >
            <option value="">{project ? t('settings.useDefault') : '—'}</option>
            {choices.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </label>
        <div className="text-xs text-fg-2">
          {t('settings.model')}
          {route ? (
            <ModelCombobox
              key={`${task}:${route.provider}:${route.model}`}
              value={route.model}
              options={options}
              placeholder={t('chooseModel')}
              ariaLabel={`${name} · ${t('settings.model')}`}
              invalid={missing}
              inputProps={{ 'data-model-of': task }}
              refreshing={refreshing}
              onChange={(model) => onEdit({ model })}
              onBlurEmpty={() => route.model}
              onCommit={onCommit}
              onRefresh={onRefresh}
            />
          ) : (
            <div className="text-fg-3">—</div>
          )}
          {missing && <div className="mt-0.5 text-2xs text-danger" role="alert" data-testid="model-required">{t('settings.modelRequired')}</div>}
        </div>
      </div>
      {route && FAMILY_TASKS.includes(task) && (
        <div className="mt-2 text-xs text-fg-2">
          <span title={t('settings.familyHint')}>{t('settings.family')}</span>
          <ModelCombobox
            key={`${task}:${route.provider}:${route.family ?? ''}:f`}
            value={route.family ?? ''}
            options={FAMILIES}
            placeholder={t('settings.familyNone')}
            ariaLabel={`${name} · ${t('settings.family')}`}
            inputProps={{ 'data-family-of': task }}
            onChange={(family) => onEdit({ family })}
            onCommit={onCommit}
          />
        </div>
      )}
      <p className="m-0 mt-2 text-2xs text-fg-3">{t(task === 'chat_primary' ? 'settings.cacheNoteChat' : 'settings.cacheNoteBackground')}</p>
      {project && route && (
        <button type="button" className="l-btn mt-2 px-3" onClick={() => onProvider(null, route, null)}>{t('settings.restoreInherit')}</button>
      )}
      <div className="mt-3 flex flex-wrap justify-end gap-1.5">
        {canFollow && <button type="button" className="l-btn px-3" onClick={onFollow}>{t('settings.followMain')}</button>}
        <button type="button" className="l-btn l-btn-subtle px-3" onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>{t('settings.cancel')}</button>
        <button type="button" className="l-btn l-btn-primary px-3" onClick={onClose}>{t('settings.closeNode')}</button>
      </div>
    </section>
  )
}

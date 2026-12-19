import type { TFunction } from 'i18next'
import { useSettingsDialog } from '../store/settings'
import type { CircuitCause, FileProblem, HealthProblem, TaskProblem } from '../../shared/workspace'

/** Localize structured problems from main (R-FS-04, R-FS-06, R-PROV-07). */

export function fileProblemText(t: TFunction, p: FileProblem): string {
  switch (p.kind) {
    case 'missing_frontmatter':
      return t('problems.file.missing_frontmatter')
    case 'yaml_syntax':
      return t('problems.file.yaml_syntax', { line: p.line })
    case 'field_required':
      return t('problems.file.field_required', { key: p.key })
    case 'field_enum':
      return t(p.line ? 'problems.file.field_enum_line' : 'problems.file.field_enum', { line: p.line, key: p.key, allowed: p.allowed.join(' | '), got: p.got })
    case 'field_invalid':
      return t(p.line ? 'problems.file.field_invalid_line' : 'problems.file.field_invalid', { line: p.line, key: p.key, message: p.message })
    case 'duplicate_id':
      return t('problems.file.duplicate_id', { id: p.id, other: p.otherFile })
    case 'missing_parent':
      return t('problems.file.missing_parent', { id: p.parentId })
    case 'invalid_parent':
      return t('problems.file.invalid_parent', { id: p.parentId })
    case 'cycle':
      return t('problems.file.cycle')
  }
}

export function healthProblemText(t: TFunction, p: HealthProblem): string {
  switch (p.kind) {
    case 'unreachable':
      return t('problems.health.unreachable', { url: p.url })
    case 'command_not_found':
      return t('problems.health.command_not_found', { command: p.command })
    case 'key_missing':
      return p.env ? t('problems.health.key_missing', { env: p.env }) : t('problems.health.key_not_saved')
    case 'http_status':
      return t('problems.health.http_status', { status: p.status })
    case 'other':
      return p.message
  }
}

export function circuitCauseText(t: TFunction, c: CircuitCause | undefined): string {
  if (!c) return t('providers.circuitGeneric')
  return c.kind === 'failures' ? t('providers.circuitFailures', { count: c.count }) : t('providers.circuitTokens', { tokens: c.tokens, budget: c.budget })
}

export function taskProblemText(t: TFunction, p: TaskProblem): string {
  switch (p.kind) {
    case 'unsupported':
      return t('problems.task.unsupported', { ext: p.ext })
    case 'unreadable':
      return t('problems.task.unreadable', { message: p.message })
    case 'cancelled':
      return t('problems.task.cancelled')
    case 'circuit_open':
      return t('problems.task.circuit_open')
    case 'no_route':
      return t('problems.task.no_route', { task: taskName(t, p.task) })
    case 'provider':
      return p.health ? healthProblemText(t, p.health) : t('problems.task.provider', { message: p.message })
    case 'invalid_output':
      return t('problems.task.invalid_output')
  }
}

/** The learner's name for a model task; an unknown one is shown as it is. */
export function taskName(t: TFunction, task: string): string {
  return t(`settings.taskInfo.${task}.name`, { defaultValue: task })
}

/**
 * A toast action for a failed task: a missing route or key is fixed in settings (at that task's row), so is an open
 * circuit; a file that cannot be read or a task the learner cancelled gets none, since trying again changes nothing.
 */
export function problemAction(t: TFunction, p: TaskProblem, retry: () => void, task?: string): { label: string; run: () => void } | undefined {
  if (p.kind === 'unsupported' || p.kind === 'cancelled' || p.kind === 'unreadable') return undefined
  const settings = p.kind === 'no_route' || p.kind === 'circuit_open' || (p.kind === 'provider' && p.health?.kind === 'key_missing')
  return settings ? { label: t('providers.openSettings'), run: () => useSettingsDialog.getState().show(p.kind === 'no_route' ? p.task : task) } : { label: t('chat.retry'), run: retry }
}

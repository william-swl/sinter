import i18n from '../i18n'
import type { ImportResult } from '../../shared/workspace'
import { toast } from '../store/toasts'
import { baseName } from '../ui/path'

/** A batch import that lost some files says how many went in and which did not (and why); a clean one says nothing. */
export function reportImport(result: ImportResult): ImportResult {
  if (result.failed.length)
    toast({
      tone: 'warn',
      title: i18n.t('left.importFailedSome', { added: result.added.length, failed: result.failed.length }),
      detail: result.failed.map((f) => `${baseName(f.path)} — ${f.reason}`).join('\n')
    })
  return result
}

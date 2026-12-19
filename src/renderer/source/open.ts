import type { TFunction } from 'i18next'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { sourceTabId, sourceTabTitle } from './tab'

/** Files being opened right now: a double click does not ask for the same outline twice. */
const opening = new Set<string>()

/** R-ING-26: open an ingested raw/ file at its first fragment; one that is not ingested only says so (and offers to ingest it). */
export async function openRawFile(file: string, name: string, opts: { indexed: boolean; busy: boolean; t: TFunction }): Promise<void> {
  const { t } = opts
  const ingest = () => void window.sinter.ingest.file(file).catch(() => toast({ tone: 'warn', title: t('left.importFailed') }))
  const notYet = (): void => void toast({ tone: 'warn', title: t('ingest.openHint'), detail: name, ...(opts.busy ? {} : { action: { label: t('ingest.now'), run: ingest } }) })
  // A file still being processed is not "not ingested yet": it says what it is doing, and offers nothing to start.
  if (opts.busy) return void toast({ tone: 'warn', title: t('ingest.busyHint'), detail: name })
  if (!opts.indexed) return notYet()
  if (opening.has(file)) return
  opening.add(file)
  let outline: Awaited<ReturnType<typeof window.sinter.source.outline>>
  try {
    outline = await window.sinter.source.outline(file)
  } catch {
    return void toast({ tone: 'warn', title: t('source.loadFailed'), detail: name })
  } finally {
    opening.delete(file)
  }
  const first = outline?.chunks[0]
  if (!outline || !first) return notYet()
  useLearning.getState().show({ id: sourceTabId(file, first.id), title: sourceTabTitle(file, first.page), data: 'source' })
}

import type { TFunction } from 'i18next'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { sourceTabId, sourceTabTitle } from './tab'

/** R-ING-26: open an ingested raw/ file at its first fragment; one that is not ingested only says so (and offers to ingest it). */
export async function openRawFile(file: string, name: string, opts: { indexed: boolean; busy: boolean; t: TFunction }): Promise<void> {
  const { t } = opts
  const ingest = () => void window.sinter.ingest.file(file)
  const notYet = (): void => void toast({ tone: 'warn', title: t('ingest.openHint'), detail: name, ...(opts.busy ? {} : { action: { label: t('ingest.now'), run: ingest } }) })
  if (!opts.indexed || opts.busy) return notYet()
  const outline = await window.sinter.source.outline(file)
  const first = outline?.chunks[0]
  if (!outline || !first) return notYet()
  useLearning.getState().show({ id: sourceTabId(file, first.id), title: sourceTabTitle(file, first.page), data: 'source' })
}

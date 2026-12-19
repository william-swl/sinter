import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'

/** Raised after a drop was imported, so the file list can show them (unfold Sources, say what was left out by the filter). */
export const IMPORTED_EVENT = 'sinter:imported'
export interface ImportedDetail { files: string[]; total: number }

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types?.includes('Files')

/** Files can be dropped anywhere in the window; they are copied into raw/ and queued. */
export function GlobalDrop() {
  const { t } = useTranslation()
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setOver(true)
    }
    const move = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setOver(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (!files.length) return
      window.sinter.ingest
        .importFiles(files)
        .then((done) => window.dispatchEvent(new CustomEvent<ImportedDetail>(IMPORTED_EVENT, { detail: { files: done, total: files.length } })))
        .catch(() => toast({ tone: 'warn', title: t('left.importFailed') }))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', move)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', move)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [t])
  if (!over) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-[65] flex items-center justify-center bg-accent/10 ring-2 ring-inset ring-accent" role="status" data-testid="drop-overlay">
      <span className="rounded-lg border border-line bg-elevated px-4 py-2 text-ui shadow-[var(--shadow-modal)]">{t('left.dropHint')}</span>
    </div>
  )
}

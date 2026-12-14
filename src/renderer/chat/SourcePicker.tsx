import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SourceOutline } from '../../shared/workspace'
import { useWorkspace } from '../store/workspace'
import { Modal } from '../ui/Modal'

/** R-CTX-11: choose one more passage of an ingested source to attach to the session. */
export function SourcePicker({ taken, onPick, onClose }: { taken: Set<string>; onPick: (pick: { source: string; chunkId: string }) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const files = (useWorkspace((s) => s.view?.raw) ?? []).filter((f) => f.indexed)
  const [file, setFile] = useState(files[0]?.file ?? '')
  const [loaded, setLoaded] = useState<{ file: string; outline: SourceOutline | null } | null>(null)
  const outline = loaded?.file === file ? loaded.outline : null
  const [filter, setFilter] = useState('')
  useEffect(() => {
    let live = true
    if (file) void window.sinter.source.outline(file).then((o) => live && setLoaded({ file, outline: o }), () => live && setLoaded({ file, outline: null }))
    return () => {
      live = false
    }
  }, [file])
  const q = filter.trim().toLowerCase()
  const rows = (outline?.chunks ?? [])
    .map((c) => ({ chunk: c, section: outline!.sections.find((s) => s.id === c.sectionId)?.title ?? c.sectionId }))
    .filter((r) => !q || r.section.toLowerCase().includes(q))
  return (
    <Modal title={t('chat.addPassage')} width="w-[520px]" onClose={onClose} testId="source-picker">
      {files.length === 0 ? (
        <p className="text-fg-3">{t('chat.noIngested')}</p>
      ) : (
        <div className="space-y-2">
          <select className="l-select !mt-0" aria-label={t('chat.pickSource')} value={file} onChange={(e) => setFile(e.target.value)}>
            {files.map((f) => (
              <option key={f.file} value={f.file}>
                {f.name}
              </option>
            ))}
          </select>
          <input className="l-input !mt-0" aria-label={t('left.filter')} placeholder={t('left.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="max-h-[40vh] overflow-auto" role="listbox" aria-label={t('chat.addPassage')}>
            {rows.map(({ chunk, section }) => {
              const used = taken.has(`${file}#${chunk.id}`)
              return (
                <button key={chunk.id} role="option" aria-selected={used} disabled={used} className="w-full text-left rounded px-2 py-1.5 hover:bg-hover disabled:opacity-50 flex items-baseline gap-2" onClick={() => onPick({ source: file, chunkId: chunk.id })}>
                  <span className="truncate flex-1">{section}</span>
                  <span className="font-mono-num text-xs text-fg-3">{chunk.page ? `p.${chunk.page} · ` : ''}{chunk.id}</span>
                </button>
              )
            })}
            {outline && rows.length === 0 && <p className="px-2 py-3 text-fg-3">{t('desk.noResults')}</p>}
          </div>
        </div>
      )}
    </Modal>
  )
}

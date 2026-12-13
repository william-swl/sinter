import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClaimDoc } from '../../shared/claims'
import { CLAIM_STATUSES, type ClaimStatus } from '../../shared/schema'
import { toast } from '../store/toasts'
import { useWorkspace } from '../store/workspace'
import { EvidencePanel } from './EvidencePanel'
import { ImpactPanel } from './ImpactPanel'
import { Lamp } from './Lamp'
import { RigorPanel } from './RigorPanel'

/** R-CLM-04: edit a claim's words. Its status is changed here by you, and nowhere else. */
export function ClaimEditor({ id }: { id: string }) {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const [disk, setDisk] = useState<ClaimDoc | null | undefined>()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [concepts, setConcepts] = useState('')
  const [raw, setRaw] = useState('')
  const [dirty, setDirty] = useState(false)

  const [latest, setLatest] = useState<ClaimDoc | null>(null)

  const load = useCallback(
    () =>
      window.sinter.claims.read(id).then(
        (doc) => doc,
        () => null
      ),
    [id]
  )
  const seed = (doc: ClaimDoc) => {
    setDisk(doc)
    setLatest(doc)
    setTitle(doc.title)
    setBody(doc.body)
    setConcepts(doc.related_concepts.join(', '))
    setRaw(doc.related_raw.join(', '))
    setDirty(false)
  }
  // First load, and every refresh of the workspace: untouched text follows the file, edited text is kept and a
  // changed file is reported instead of being merged silently.
  useEffect(() => {
    let live = true
    void load().then((doc) => {
      if (!live) return
      if (!doc) return void (disk === undefined && setDisk(null))
      if (disk === undefined || !dirty) seed(doc)
      else setLatest(doc)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, view])

  if (disk === undefined) return <p className="p-4">{t('desk.loading')}</p>
  if (disk === null) return <p className="p-4">{t('desk.fail')}</p>
  const conflict = dirty && latest !== null && latest.hash !== disk.hash
  const list = (s: string) => s.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  const save = async () => {
    const outcome = await window.sinter.claims.update({ id, hash: disk.hash, title, body, related_concepts: list(concepts), related_raw: list(raw) })
    if (outcome !== 'ok') return void toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
    const doc = await load()
    if (doc) seed(doc)
  }
  const setStatus = async (status: ClaimStatus) => {
    const outcome = await window.sinter.claims.setStatus({ id, hash: disk.hash, status })
    if (outcome !== 'ok') toast({ tone: 'warn', title: t(`claims.outcome.${outcome}`) })
    const doc = await load()
    if (doc && !dirty) seed(doc)
    else if (doc) setLatest(doc)
  }

  return (
    <div
      className="h-full flex flex-col overflow-auto p-4 gap-3 text-ui [&_input]:border [&_select]:border [&_input]:border-line [&_select]:border-line [&_input]:p-1 [&_select]:p-1 [&_select]:bg-surface"
      data-testid="claim-editor"
      onKeyDown={(e) => {
        if (e.metaKey && e.key === 's') {
          e.preventDefault()
          void save()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono-num text-meta px-2 rounded-full border border-line-subtle">{disk.id}</span>
        <Lamp kind="evidence" value={disk.evidence_light} />
        <Lamp kind="rigor" value={disk.rigor_light} />
        {disk.impact_alert && <span className="px-2 rounded-full border border-danger/40 text-meta text-danger">⚠ {t('claims.impact')}</span>}
      </div>
      <ImpactPanel doc={disk} reload={async () => { const doc = await load(); if (doc && !dirty) seed(doc); else if (doc) setLatest(doc) }} />
      <EvidencePanel id={id} />
      <RigorPanel doc={disk} reload={async () => { const doc = await load(); if (doc && !dirty) seed(doc); else if (doc) setLatest(doc) }} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-2">
          <span className="text-meta text-fg-3">{t('claims.status.label')}</span>
          <select aria-label={t('claims.status.label')} value={disk.status} onChange={(e) => void setStatus(e.target.value as ClaimStatus)}>
            {CLAIM_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`claims.status.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <span className="text-meta text-fg-2">{t('claims.status.onlyYou')}</span>
      </div>
      {conflict && (
        <div role="alert" className="border-l-2 border-exploring p-2" data-testid="claim-conflict">
          {t('desk.conflict')}
          <button className="l-btn text-accent-soft ml-2" onClick={() => latest && seed(latest)}>
            {t('desk.reload')}
          </button>
        </div>
      )}
      <input className="font-semibold text-body" aria-label={t('desk.title')} value={title} onChange={(e) => (setTitle(e.target.value), setDirty(true))} />
      <label>
        {t('claims.relatedConcepts')}
        <input className="w-full" value={concepts} onChange={(e) => (setConcepts(e.target.value), setDirty(true))} />
      </label>
      <label>
        {t('desk.related')}
        <input className="w-full" value={raw} onChange={(e) => (setRaw(e.target.value), setDirty(true))} />
      </label>
      <textarea
        aria-label="Markdown"
        className="flex-1 min-h-40 border border-line rounded-lg p-3 font-mono-num text-fg-body select-text"
        value={body}
        onChange={(e) => (setBody(e.target.value), setDirty(true))}
      />
      <button className="l-btn bg-accent text-on-accent self-end px-3" disabled={!dirty || conflict} onClick={() => void save()}>
        {t('desk.save')} ⌘S
      </button>
    </div>
  )
}

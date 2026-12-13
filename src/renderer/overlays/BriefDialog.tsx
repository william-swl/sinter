import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'

type Preview = { title: string; markdown: string; hash: string; flagged: number }

/** R-BRIEF-02: choose what goes in, read the Markdown that would be saved, and save exactly that. */
export function BriefDialog() {
  const { t, i18n } = useTranslation()
  const view = useWorkspace((s) => s.view)!
  const [concepts, setConcepts] = useState<Set<string>>(new Set())
  const [claims, setClaims] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<Preview | null>(null)
  const [message, setMessage] = useState('')
  const zh = i18n.language === 'zh'
  const request = { concepts: [...concepts].sort(), claims: [...claims].sort(), zh }

  useEffect(() => {
    let live = true
    void window.sinter.brief.preview({ concepts: [...concepts].sort(), claims: [...claims].sort(), zh }).then(
      (p) => live && (setPreview(p), setMessage('')),
      () => live && setMessage(t('brief.failed'))
    )
    return () => {
      live = false
    }
  }, [concepts, claims, zh, view, t])

  const toggle = (set: Set<string>, id: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    apply(next)
  }
  const exportBrief = async () => {
    if (!preview) return
    const out = await window.sinter.brief.export(request, preview.hash).catch(() => null)
    if (!out) return setMessage(t('brief.failed'))
    setMessage(out.status === 'saved' ? t('brief.saved', { path: out.path }) : t(`brief.${out.status}`))
  }
  const empty = view.concepts.length === 0 && view.claims.length === 0
  return (
    <div className="space-y-3" data-testid="brief-dialog">
      <p className="text-meta text-fg-2">{t('brief.help')}</p>
      {empty && <p className="text-fg-2">{t('brief.none')}</p>}
      {view.claims.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-meta text-fg-3">{t('brief.claims')}</legend>
          {view.claims.map((c) => (
            <label key={c.id} className="flex items-center gap-2">
              <input type="checkbox" className="l-check" checked={claims.has(c.id)} onChange={() => toggle(claims, c.id, setClaims)} />
              {c.title}
            </label>
          ))}
        </fieldset>
      )}
      {view.concepts.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-meta text-fg-3">{t('brief.concepts')}</legend>
          {view.concepts.map((c) => (
            <label key={c.id} className="flex items-center gap-2">
              <input type="checkbox" className="l-check" checked={concepts.has(c.id)} onChange={() => toggle(concepts, c.id, setConcepts)} />
              {c.title}
            </label>
          ))}
        </fieldset>
      )}
      <div className="text-meta text-fg-3">{t('brief.preview')}</div>
      <pre className="select-text whitespace-pre-wrap break-words max-h-[36vh] overflow-auto text-meta border border-line-subtle rounded p-2" data-testid="brief-preview">
        {preview?.markdown ?? ''}
      </pre>
      <div className="flex items-center gap-3">
        {preview && preview.flagged > 0 && <span className="text-meta text-review">{t('brief.flagged', { count: preview.flagged })}</span>}
        <span className="flex-1" />
        <button className="l-btn l-btn-primary px-3" disabled={!preview} onClick={() => void exportBrief()}>
          {t('brief.export')}
        </button>
      </div>
      {message && (
        <p role="status" className="select-text break-all">
          {message}
        </p>
      )}
    </div>
  )
}

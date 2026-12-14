import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'

type Preview = { title: string; markdown: string; hash: string; flagged: number }

/** "All" / "None" for one group of checkboxes. */
function Bulk({ ids, chosen, apply }: { ids: string[]; chosen: Set<string>; apply: (next: Set<string>) => void }) {
  const { t } = useTranslation()
  return (
    <span className="ml-auto flex gap-1">
      <button type="button" className="l-btn l-btn-sm" disabled={ids.every((id) => chosen.has(id))} onClick={() => apply(new Set(ids))}>
        {t('brief.selectAll')}
      </button>
      <button type="button" className="l-btn l-btn-sm" disabled={chosen.size === 0} onClick={() => apply(new Set())}>
        {t('brief.clear')}
      </button>
    </span>
  )
}

/** R-BRIEF-02: choose what goes in, read the Markdown that would be saved, and save exactly that. */
export function BriefDialog() {
  const { t, i18n } = useTranslation()
  const view = useWorkspace((s) => s.view)!
  const [concepts, setConcepts] = useState<Set<string>>(new Set())
  const [claims, setClaims] = useState<Set<string>>(new Set())
  // The preview belongs to the choice it was made for: while another choice is being previewed there is none to copy or export.
  const [made, setMade] = useState<{ key: string; preview: Preview | null }>({ key: '', preview: null })
  const [message, setMessage] = useState('')
  const [exporting, setExporting] = useState(false)
  const [copied, setCopied] = useState(false)
  const zh = i18n.language === 'zh'
  const request = { concepts: [...concepts].sort(), claims: [...claims].sort(), zh }
  const key = JSON.stringify(request) + view.root
  const preview = made.key === key ? made.preview : null
  const updating = made.key !== key

  // R-BRIEF-02: the preview follows the choice (and the workspace); what was said about the last export stays until the text itself changes.
  const lastHash = useRef('')
  const nothing = concepts.size === 0 && claims.size === 0
  useEffect(() => {
    let live = true
    void window.sinter.brief.preview({ concepts: [...concepts].sort(), claims: [...claims].sort(), zh }).then(
      (p) => {
        if (!live) return
        setMade({ key, preview: p })
        if (lastHash.current !== p.hash) setMessage('')
        lastHash.current = p.hash
      },
      () => {
        if (!live) return
        setMade({ key, preview: null })
        setMessage(t('brief.failed'))
      }
    )
    return () => {
      live = false
    }
  }, [concepts, claims, zh, view, t, key])

  const toggle = (set: Set<string>, id: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    apply(next)
  }
  const exportBrief = async () => {
    if (!preview || exporting) return
    setExporting(true)
    const out = await window.sinter.brief.export(request, preview.hash).catch(() => null)
    setExporting(false)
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
          <legend className="flex w-full items-center gap-2 text-meta text-fg-3">
            {t('brief.claims')}
            <Bulk ids={view.claims.map((c) => c.id)} chosen={claims} apply={setClaims} />
          </legend>
          <div className="max-h-[24vh] overflow-y-auto space-y-1" data-testid="brief-claims">
            {view.claims.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" className="l-check" checked={claims.has(c.id)} onChange={() => toggle(claims, c.id, setClaims)} />
                {c.title}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {view.concepts.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="flex w-full items-center gap-2 text-meta text-fg-3">
            {t('brief.concepts')}
            <Bulk ids={view.concepts.map((c) => c.id)} chosen={concepts} apply={setConcepts} />
          </legend>
          <div className="max-h-[24vh] overflow-y-auto space-y-1" data-testid="brief-concepts">
            {view.concepts.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" className="l-check" checked={concepts.has(c.id)} onChange={() => toggle(concepts, c.id, setConcepts)} />
                {c.title}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="text-meta text-fg-3">{t('brief.preview')}</div>
      <pre className="select-text whitespace-pre-wrap break-words max-h-[36vh] overflow-auto text-meta border border-line-subtle rounded p-2" data-testid="brief-preview">
        {updating ? t('brief.updating') : (preview?.markdown ?? '')}
      </pre>
      <div className="flex items-center gap-3">
        {preview && preview.flagged > 0 && <span className="text-meta text-review">{t('brief.flagged', { count: preview.flagged })}</span>}
        <span className="flex-1" />
        <button
          className="l-btn px-3"
          disabled={!preview?.markdown || nothing}
          onClick={() => {
            void navigator.clipboard.writeText(preview?.markdown ?? '').then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {copied ? t('chat.copied') : t('brief.copy')}
        </button>
        <button className="l-btn l-btn-primary px-3" disabled={!preview || exporting || nothing} aria-busy={exporting || updating} onClick={() => void exportBrief()}>
          {t(exporting ? 'brief.exporting' : 'brief.export')}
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

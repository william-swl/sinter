import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'
import { RichText } from '../chat/RichText'
import { useWorkspace } from '../store/workspace'

type Preview = { title: string; markdown: string; hash: string; flagged: number }

/** "All" / "None" for one group of checkboxes. */
function Bulk({ ids, chosen, apply, filtered }: { ids: string[]; chosen: Set<string>; apply: (next: Set<string>) => void; filtered: boolean }) {
  const { t } = useTranslation()
  return (
    <span className="ml-auto flex gap-1">
      <button type="button" className="l-btn l-btn-sm" disabled={ids.length === 0 || ids.every((id) => chosen.has(id))} onClick={() => apply(new Set([...chosen, ...ids]))}>
        {t(filtered ? 'brief.selectFiltered' : 'brief.selectAll')}
      </button>
      <button type="button" className="l-btn l-btn-sm" disabled={!ids.some((id) => chosen.has(id))} onClick={() => apply(new Set([...chosen].filter((id) => !ids.includes(id))))}>
        {t(filtered ? 'brief.clearFiltered' : 'brief.clear')}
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
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null)
  const [exporting, setExporting] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false; clearTimeout(timer.current) }, [])
  const [copied, setCopied] = useState(false)
  // R-BRIEF-03: the right side shows the brief as it reads, or as the Markdown that will be saved.
  const [source, setSource] = useState(false)
  const [query, setQuery] = useState('')
  const zh = i18n.language.startsWith('zh')
  const request = { concepts: [...concepts].sort(), claims: [...claims].sort(), zh }
  const key = JSON.stringify(request) + view.root
  // What the preview is built from: the chosen concepts and claims and the sources they cite, so an audit light elsewhere or a map zoom does not ask again.
  const chosen = JSON.stringify([view.concepts.filter((c) => concepts.has(c.id)), view.claims.filter((c) => claims.has(c.id)), view.raw])
  const preview = made.key === key ? made.preview : null
  const nothing = concepts.size === 0 && claims.size === 0
  // Nothing chosen has no brief to build: no request is made, and nothing is waited for.
  const updating = made.key !== key && !nothing

  // R-BRIEF-02: the preview follows the choice (and the workspace); what was said about the last export stays until the text itself changes.
  const lastHash = useRef('')
  useEffect(() => {
    if (nothing) return
    let live = true
    // Ticking through a list asks for a new preview with every click; only the one the hand has settled on is built.
    const timer = setTimeout(() => {
      void window.sinter.brief.preview({ concepts: [...concepts].sort(), claims: [...claims].sort(), zh }).then(
        (p) => {
          if (!live) return
          setMade({ key, preview: p })
          if (lastHash.current !== p.hash) setMessage(null)
          lastHash.current = p.hash
        },
        () => {
          if (!live) return
          setMade({ key, preview: null })
          setMessage({ text: t('brief.failed'), tone: 'error' })
        }
      )
    }, 120)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [concepts, claims, zh, chosen, t, key, nothing])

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
    if (!mounted.current) return
    setExporting(false)
    if (!out) return setMessage({ text: t('brief.failed'), tone: 'error' })
    setMessage(out.status === 'saved' ? { text: t('brief.saved', { path: out.path }), tone: 'ok' } : { text: t(`brief.${out.status}`), tone: 'info' })
  }
  const empty = view.concepts.length === 0 && view.claims.length === 0
  const q = query.trim().toLowerCase()
  const shownClaims = view.claims.filter((c) => !q || c.title.toLowerCase().includes(q))
  const shownConcepts = view.concepts.filter((c) => !q || c.title.toLowerCase().includes(q))
  /** Chosen items the search is hiding right now. */
  const hiddenChosen = (chosen: Set<string>, shown: { id: string }[]) => [...chosen].filter((id) => !shown.some((c) => c.id === id)).length
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]" data-testid="brief-dialog">
      <div className="space-y-3 min-w-0">
        <p className="m-0 text-meta text-fg-2">{t('brief.help')}</p>
        {empty && <p className="text-fg-2">{t('brief.none')}</p>}
        {!empty && (
          // The clear button sits inside the box, so showing it moves nothing below it.
          <div className="relative">
            <input className={`l-input !mt-0 ${q ? 'pr-8' : ''}`} aria-label={t('brief.search')} placeholder={t('brief.search')} value={query} onKeyDown={e => { if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) { e.stopPropagation(); setQuery('') } }} onChange={(e) => setQuery(e.target.value)} />
            {q && (
              <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg" aria-label={t('left.clearFilter')} title={t('left.clearFilter')} onClick={() => setQuery('')}>
                ×
              </button>
            )}
          </div>
        )}
        {view.claims.length > 0 && (
          <fieldset className="space-y-1 border-0 p-0 m-0">
            <legend className="flex w-full items-center gap-2 text-meta text-fg-3">
              {t('brief.claims')} · {t('briefCount', { n: claims.size, total: view.claims.length })} {q && t('filteredOnly')}
              <Bulk ids={shownClaims.map((c) => c.id)} chosen={claims} apply={setClaims} filtered={!!q} />
            </legend>
            {q && hiddenChosen(claims, shownClaims) > 0 && <p className="m-0 text-meta text-fg-3" data-testid="brief-claims-hidden">{t('brief.hiddenChosen', { count: hiddenChosen(claims, shownClaims) })}</p>}
            <div className="max-h-[26vh] overflow-y-auto space-y-1" data-testid="brief-claims">
              {shownClaims.length === 0 && <p className="m-0 text-meta text-fg-3">{t('desk.noResults')}</p>}
              {shownClaims.map((c) => (
                <label key={c.id} className="flex items-center gap-2">
                  <input type="checkbox" className="l-check" checked={claims.has(c.id)} onChange={() => toggle(claims, c.id, setClaims)} />
                  {c.title}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {view.concepts.length > 0 && (
          <fieldset className="space-y-1 border-0 p-0 m-0">
            <legend className="flex w-full items-center gap-2 text-meta text-fg-3">
              {t('brief.concepts')} · {t('briefCount', { n: concepts.size, total: view.concepts.length })} {q && t('filteredOnly')}
              <Bulk ids={shownConcepts.map((c) => c.id)} chosen={concepts} apply={setConcepts} filtered={!!q} />
            </legend>
            {q && hiddenChosen(concepts, shownConcepts) > 0 && <p className="m-0 text-meta text-fg-3" data-testid="brief-concepts-hidden">{t('brief.hiddenChosen', { count: hiddenChosen(concepts, shownConcepts) })}</p>}
            <div className="max-h-[26vh] overflow-y-auto space-y-1" data-testid="brief-concepts">
              {shownConcepts.length === 0 && <p className="m-0 text-meta text-fg-3">{t('desk.noResults')}</p>}
              {shownConcepts.map((c) => (
                <label key={c.id} className="flex items-center gap-2">
                  <input type="checkbox" className="l-check" checked={concepts.has(c.id)} onChange={() => toggle(concepts, c.id, setConcepts)} />
                  {c.title}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>
      <div className="space-y-2 min-w-0 flex flex-col">
        <div className="flex items-center gap-2 text-meta text-fg-3">
          <span>{t('brief.preview')}</span>
          <span className="flex-1" />
          <span className="inline-flex rounded-md border border-line overflow-hidden" role="group" aria-label={t('brief.view')}>
            {([false, true] as const).map((v) => (
              <button key={String(v)} type="button" aria-pressed={source === v} className="px-2 py-0.5 aria-pressed:bg-[var(--bg-selected)]" onClick={() => setSource(v)}>
                {t(v ? 'brief.viewSource' : 'brief.viewRendered')}
              </button>
            ))}
          </span>
        </div>
        <div className="select-text max-h-[52vh] min-h-40 overflow-auto border border-line-subtle rounded p-3 text-meta" data-testid="brief-preview">
          {updating ? (
            t('brief.updating')
          ) : source ? (
            <pre className="m-0 whitespace-pre-wrap break-words">{preview?.markdown ?? ''}</pre>
          ) : (
            <div className="text-body leading-[1.65] text-fg-body">
              <RichText text={preview?.markdown ?? ''} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          {preview && preview.flagged > 0 && <span className="text-meta text-review">{t('brief.flagged', { count: preview.flagged })}</span>}
          <span className="flex-1" />
          <button
            className="l-btn px-3"
            disabled={!preview?.markdown || nothing}
            onClick={() => {
              void navigator.clipboard.writeText(preview?.markdown ?? '').then(() => {
                setCopied(true)
                clearTimeout(timer.current)
                timer.current = setTimeout(() => setCopied(false), 1500)
              }).catch(() => toast({ tone: 'warn', title: t('chat.copyFailed') }))
            }}
          >
            {copied ? t('chat.copied') : t('brief.copy')}
          </button>
          <button className="l-btn l-btn-primary px-3" disabled={!preview || exporting || nothing} aria-busy={exporting || updating} onClick={() => void exportBrief()}>
            {t(exporting ? 'brief.exporting' : 'brief.export')}
          </button>
        </div>
        {message && (
          <p role="status" className={`m-0 select-text break-all ${message.tone === 'error' ? 'text-danger' : message.tone === 'ok' ? 'text-mastered' : ''}`}>
            {message.text}
          </p>
        )}
      </div>
    </div>
  )
}

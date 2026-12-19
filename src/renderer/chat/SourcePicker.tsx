import { pickerExcerpts } from './excerpts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_MANUAL_SOURCES, type SearchHit, type SourceOutline } from '../../shared/workspace'
import { searchable } from '../../shared/search-query'
import { useWorkspace } from '../store/workspace'
import { Modal } from '../ui/Modal'

type Pick = { source: string; chunkId: string }
const keyOf = (p: Pick) => `${p.source}#${p.chunkId}`

/** R-CTX-11: the first lines of a passage, read once when its row appears; what cannot be read just shows nothing. */
function Excerpt({ pick }: { pick: Pick }) {
  const excerpts = pickerExcerpts
  const key = keyOf(pick)
  const [text, setText] = useState(excerpts.get(key) ?? '')
  // Only a row that has scrolled into view is read, so a long file does not start hundreds of reads at once.
  const mark = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = mark.current
    if (seen || !el) return
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true))
    watch.observe(el)
    return () => watch.disconnect()
  }, [seen])
  useEffect(() => {
    if (excerpts.has(key)) return
    if (!seen) return
    let live = true
    void Promise.resolve(window.sinter.source.read(pick.source, pick.chunkId)).then(
      (p) => {
        const short = (p?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
        excerpts.set(key, short)
        if (live) setText(short)
      },
      // Not remembered: scrolling past does not ask again within this opening, but the next opening of the picker tries once more.
      () => undefined
    )
    return () => {
      live = false
    }
  }, [seen, key, pick.source, pick.chunkId, excerpts])
  const visible = excerpts.get(key) ?? text
  return visible ? (
    <span ref={mark} className="block truncate text-xs text-fg-3">
      {visible}
    </span>
  ) : (
    <span ref={mark} className="block h-4" aria-hidden />
  )
}

/** R-CTX-11: a passage's text, read when its row is opened. */
function Preview({ pick }: { pick: Pick }) {
  const { t } = useTranslation()
  const [text, setText] = useState<string | null | undefined>()
  useEffect(() => {
    let live = true
    void window.sinter.source.read(pick.source, pick.chunkId).then(
      (p) => live && setText(p.text),
      () => live && setText(null)
    )
    return () => {
      live = false
    }
  }, [pick.source, pick.chunkId])
  return (
    <div className="mx-2 mb-1 ml-8 border-l-2 border-line pl-2 text-xs text-fg-2 whitespace-pre-wrap max-h-40 overflow-auto select-text" data-testid="passage-preview">
      {text === undefined ? t('desk.loading') : text === null ? t('desk.fail') : text.length > 1200 ? `${text.slice(0, 1200)}${t('chat.previewTruncated', { count: text.length })}` : text}
    </div>
  )
}

/**
 * R-CTX-11: choose which passages of the ingested sources a session reads from. Tick as many as you like (up to the limit),
 * open a row to read the passage first, then apply once; passages already attached are ticked, and unticking one removes it.
 */
export function SourcePicker({ attached, onApply, onClose }: { attached: Pick[]; onApply: (picks: Pick[]) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const files = (useWorkspace((s) => s.view?.raw) ?? []).filter((f) => f.indexed)
  const [file, setFile] = useState(files[0]?.file ?? '')
  const [loaded, setLoaded] = useState<{ file: string; outline: SourceOutline | null } | null>(null)
  const outline = loaded?.file === file ? loaded.outline : null
  const [filter, setFilter] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [chosen, setChosen] = useState<Map<string, Pick>>(() => new Map(attached.map((p) => [keyOf(p), p])))
  const [open, setOpen] = useState<string | null>(null)
  const [searchTry, setSearchTry] = useState(0)
  // The ingested files at the time of the search: a search made before a file came or went no longer describes the library.
  const library = files.map((f) => f.file).join('|')
  const [found, setFound] = useState<{ query: string; library: string; hits: SearchHit[]; failed?: boolean }>({ query: '', library: '', hits: [] })
  // R-CTX-16: a typed query looks through every source, or only through the file chosen above.
  const [scope, setScope] = useState<'all' | 'file'>('file')
  useEffect(() => {
    let live = true
    if (file) void window.sinter.source.outline(file).then((o) => live && setLoaded({ file, outline: o }), () => live && setLoaded({ file, outline: null }))
    return () => {
      live = false
    }
  }, [file, attempt])
  const query = filter.trim()
  useEffect(() => {
    if (scope !== 'all' || !searchable(query)) return
    let live = true
    const timer = setTimeout(() => {
      void window.sinter.workspace.search(query).then(
        (hits) => live && setFound({ query, library, hits }),
        () => live && setFound({ query, library, hits: [], failed: true })
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, scope, searchTry, library])
  const hits = scope === 'all' && searchable(query) && found.query === query && found.library === library ? found.hits.filter((h): h is Extract<SearchHit, { kind: 'raw' }> => h.kind === 'raw') : null
  const searching = scope === 'all' && searchable(query) && (found.query !== query || found.library !== library)
  const searchFailed = scope === 'all' && searchable(query) && found.query === query && found.library === library && !!found.failed
  const loading = scope === 'file' && !!file && loaded?.file !== file
  const failed = scope === 'file' && !!file && loaded?.file === file && !loaded.outline
  const q = filter.trim().toLowerCase()
  const sectionTitles = useMemo(() => new Map((outline?.sections ?? []).map((s) => [s.id, s.title])), [outline])
  const rows = (outline?.chunks ?? [])
    .map((c) => ({ chunk: c, section: sectionTitles.get(c.sectionId) ?? c.sectionId }))
    .filter((r) => !q || [r.section, r.chunk.id, r.chunk.page ? `p.${r.chunk.page}` : '', r.chunk.page ? `p${r.chunk.page}` : ''].some((x) => x.toLowerCase().includes(q)))
  const toggle = (p: Pick) =>
    setChosen((prev) => {
      const next = new Map(prev)
      if (next.has(keyOf(p))) next.delete(keyOf(p))
      else next.set(keyOf(p), p)
      return next
    })
  const over = chosen.size > MAX_MANUAL_SOURCES
  const full = chosen.size >= MAX_MANUAL_SOURCES
  const nameOf = (source: string) => files.find((f) => f.file === source)?.name ?? source
  const changed = chosen.size !== attached.length || attached.some((p) => !chosen.has(keyOf(p)))
  return (
    <Modal title={t('chat.addPassage')} width="w-[540px]" onClose={onClose} testId="source-picker">
      {files.length === 0 ? (
        <p className="text-fg-3">{t('chat.noIngested')}</p>
      ) : (
        <div className="space-y-2">
          <select disabled={scope === 'all'}
            className="l-select !mt-0"
            aria-label={t('chat.pickSource')}
            value={file}
            onChange={(e) => {
              // Another file starts with a clean filter and nothing opened.
              setFile(e.target.value)
              setFilter('')
              setOpen(null)
            }}
          >
            {files.map((f) => (
              <option key={f.file} value={f.file}>
                {f.name}
              </option>
            ))}
          </select>
          <div className="flex gap-1.5" role="group" aria-label={t('chat.pickScope')}>
            {(['file', 'all'] as const).map((k) => (
              <button key={k} type="button" className="l-pill" aria-pressed={scope === k} onClick={() => (setScope(k), setOpen(null))}>
                {t(k === 'all' ? 'chat.scopeAll' : 'chat.scopeFile')}
              </button>
            ))}
          </div>
          <input className="l-input !mt-0" aria-label={t('left.filter')} placeholder={t('left.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          {chosen.size > 0 && (
            <div className="flex flex-wrap gap-1" data-testid="picked-tags">
              {[...chosen.values()].map((p) => (
                <span key={keyOf(p)} className="inline-flex items-center gap-1 rounded-full border border-line-subtle px-2 text-meta text-fg-2">
                  {nameOf(p.source)} · {p.chunkId}
                  <button type="button" className="text-fg-3 hover:text-fg" aria-label={t('chat.removePicked', { name: `${nameOf(p.source)} ${p.chunkId}` })} onClick={() => toggle(p)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {loading && <p role="status" className="px-2 py-3 text-fg-3">{t('desk.loading')}</p>}
          {failed && (
            <p role="alert" className="px-2 py-3 text-danger">
              {t('chat.outlineFailed')}{' '}
              <button type="button" className="underline" onClick={() => (setLoaded(null), setAttempt((n) => n + 1))}>
                {t('desk.retry')}
              </button>
            </p>
          )}
          <div className="max-h-[40vh] overflow-auto" role="group" aria-label={t('chat.addPassage')}>
            {hits &&
              hits.map((h) => {
                const pick = { source: h.source, chunkId: h.chunkId }
                const key = keyOf(pick)
                // Two hits in one passage open their previews separately.
                const hitKey = `${key}@${h.at}`
                return (
                  <div key={hitKey} data-testid="picker-hit">
                  <label className="flex items-start gap-2 rounded px-2 py-1.5 hover:bg-hover">
                    <input type="checkbox" className="l-check mt-1" checked={chosen.has(key)} disabled={full && !chosen.has(key)} onChange={() => toggle(pick)} aria-label={`${nameOf(h.source)} ${h.chunkId}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        {nameOf(h.source)}
                        {h.page ? ` · ${t('chat.pageN', { n: h.page })}` : ''}
                        <span className="text-fg-3 font-mono-num text-xs"> · {h.chunkId}</span>
                      </span>
                      <span className="block text-xs text-fg-3 line-clamp-2">
                        {h.before}
                        <mark className="bg-transparent text-fg font-medium">{h.match}</mark>
                        {h.after}
                      </span>
                    </span>
                  </label>
                  <div className="flex justify-end px-2">
                    <button type="button" className="l-btn l-btn-subtle l-btn-sm" aria-expanded={open === hitKey} aria-label={`${t(open === hitKey ? 'chat.hidePreview' : 'chat.preview')} · ${nameOf(h.source)}`} onClick={() => setOpen(open === hitKey ? null : hitKey)}>
                      {t(open === hitKey ? 'chat.hidePreview' : 'chat.preview')}
                    </button>
                  </div>
                  {open === hitKey && <Preview pick={pick} />}
                  </div>
                )
              })}
            {searching && <p role="status" className="px-2 py-3 text-fg-3">{t('desk.searching')}</p>}
            {searchFailed && (
              <p role="alert" className="px-2 py-3 text-danger">
                {t('chat.searchFailed')}{' '}
                <button type="button" className="underline" onClick={() => (setFound({ query: '', library: '', hits: [] }), setSearchTry((n) => n + 1))}>
                  {t('desk.retry')}
                </button>
              </p>
            )}
            {scope === 'all' && !searchable(query) && <p className="px-2 py-3 text-fg-3" data-testid="picker-hint">{t('chat.searchHint')}</p>}
            {hits && hits.length === 0 && !searchFailed && <p className="px-2 py-3 text-fg-3">{t('desk.noResults')}</p>}
            {scope === 'file' && !hits && !searching && !searchFailed && rows.map(({ chunk, section }) => {
              const pick = { source: file, chunkId: chunk.id }
              const key = keyOf(pick)
              return (
                <div key={key}>
                  <div className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-hover">
                    <label className="flex flex-1 min-w-0 items-baseline gap-2">
                      <input type="checkbox" className="l-check" checked={chosen.has(key)} disabled={full && !chosen.has(key)} onChange={() => toggle(pick)} aria-label={`${section} ${chunk.id}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          {chunk.page ? `${t('chat.pageN', { n: chunk.page })} · ` : ''}
                          {section}
                        </span>
                        <Excerpt pick={pick} />
                      </span>
                    </label>
                    <button type="button" className="l-btn l-btn-subtle l-btn-sm" aria-expanded={open === key} aria-label={`${t(open === key ? 'chat.hidePreview' : 'chat.preview')} · ${section}`} onClick={() => setOpen(open === key ? null : key)}>
                      {t(open === key ? 'chat.hidePreview' : 'chat.preview')}
                    </button>
                  </div>
                  {open === key && <Preview pick={pick} />}
                </div>
              )
            })}
            {scope === 'file' && !hits && !searching && !searchFailed && outline && rows.length === 0 && <p className="px-2 py-3 text-fg-3">{t('desk.noResults')}</p>}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-line-subtle pt-2">
            <span className={`text-meta ${over ? 'text-danger' : 'text-fg-3'}`} data-testid="picker-count">
              {t('chat.pickedCount', { count: chosen.size, max: MAX_MANUAL_SOURCES })}
              {full && !over ? ` · ${t('chat.limitReached')}` : ''}
            </span>
            <button type="button" className="l-btn l-btn-primary" disabled={over || !changed} onClick={() => onApply([...chosen.values()])}>
              {t('chat.applyPassages')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_LINK_BYTES, MAX_LINKS_PER_FETCH, type LinkCandidate, type LinkResult } from '../../shared/sources'
import { Copy, ExternalLink } from 'lucide-react'
import { openWeb } from '../browser/BrowserTab'
import { FilterPill } from '../ui/Switch'
import { openRawFile } from './open'
import { useLearning } from '../store/learning'
import { useWorkspace } from '../store/workspace'
import { toast } from '../store/toasts'
import { SourcePanel } from './SourcePanel'

/** What a fetched link offers next: read it into the knowledge base, or look at it. */
function SavedActions({ file }: { file: string }) {
  const { t } = useTranslation()
  const raw = useWorkspace((s) => s.view?.raw.find((f) => f.file === file))
  const busy = useLearning((s) => s.ingest.some((i) => i.file === file))
  return (
    <>
      {!raw?.indexed && !busy && (
        <button className="l-btn l-btn-subtle h-6 px-2" onClick={() => void window.sinter.ingest.file(file).catch(() => toast({ tone: 'warn', title: t('left.importFailed') }))}>
          {t('sources.links.ingestNow')}
        </button>
      )}
      <button className="l-btn l-btn-subtle h-6 px-2" onClick={() => void openRawFile(file, raw?.name ?? file, { indexed: !!raw?.indexed, busy, t })}>
        {t('desk.openIngested')}
      </button>
    </>
  )
}

/** R-SRC-04 / R-SRC-05: links found in a report. Nothing is requested until some are selected and fetched. */
export function LinksView({ file }: { file: string }) {
  const { t } = useTranslation()
  const [links, updateLinks] = useState<LinkCandidate[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<Map<string, LinkResult>>(new Map())
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [kindFilter, setKindFilter] = useState<'all' | 'web' | 'pdf'>('all')
  const [stateFilter, setStateFilter] = useState<'all' | 'todo' | 'done' | 'attention'>('all')

  const anchor = useRef<string | null>(null)
  const candidates = useRef(new Set<string>())
  // The listeners below read the current wording through this, so a language switch does not fetch the links again.
  const say = useRef(t)
  useEffect(() => {
    say.current = t
  })
  const setLinks = (rows: LinkCandidate[]) => {
    const urls = new Set(rows.map(row => row.url))
    updateLinks(rows)
    setSelected(prev => new Set([...prev].filter(url => urls.has(url))))
  }
  // A refresh that fails says so on its own; the fetch it follows has already been reported as it was.
  const reload = () => window.sinter.sources.links(file).then(setLinks).catch(() => toast({ tone: 'warn', title: t('sources.links.refreshFailed') }))
  useEffect(() => {
    let live = true
    candidates.current = new Set()
    // A fetch that ran while this view was closed: its results are read back .
    void window.sinter.sources.linkResults(file).then(
      (known) => live && known.length && setResults((now) => (now.size ? now : new Map(known.map((r) => [r.url, r])))),
      () => undefined
    )
    void window.sinter.sources.links(file).then(
      (l) => live && (setLinks(l), setFailed(false)),
      () => live && setFailed(true)
    )
    const off = window.sinter.on('sources:linksProgress', (p) => {
      if (p.file !== file) return
      setResults(new Map(p.results.map((r) => [r.url, r])))
      // The list is read again only when a redirect names an address not seen before, not on every progress report.
      const fresh = p.results.filter((r) => r.state === 'cross_site' && r.candidate && !candidates.current.has(r.candidate))
      for (const r of fresh) candidates.current.add(r.candidate!)
      if (fresh.length) void window.sinter.sources.links(file).then((l) => live && setLinks(l), () => live && toast({ tone: 'warn', title: say.current('sources.links.refreshFailed') }))
    })
    return () => {
      live = false
      off()
    }
  }, [file, attempt])

  const matches = (l: LinkCandidate) => {
    const r = results.get(l.url)
    if (kindFilter !== 'all' && l.kind !== kindFilter) return false
    if (stateFilter === 'todo') return !r || r.state === 'queued'
    if (stateFilter === 'done') return r?.state === 'done'
    if (stateFilter === 'attention') return !!r && ['failed', 'login_required', 'cancelled', 'cross_site'].includes(r.state)
    return true
  }
  const running = useMemo(() => [...results.values()].some((r) => r.state === 'queued' || r.state === 'fetching'), [results])
  if (!links)
    return failed ? (
      <div className="h-full grid place-items-center p-4 text-center" role="alert">
        <div>
          <p className="m-0 text-danger">{t('sources.links.loadFailed')}</p>
          <button className="l-btn mt-2 px-3" onClick={() => (setFailed(false), setAttempt((n) => n + 1))}>
            {t('desk.retry')}
          </button>
        </div>
      </div>
    ) : (
      <p className="p-4 text-fg-3" role="status">
        {t('desk.loading')}
      </p>
    )
  const visible = links.filter(matches).map(l => l.url)
  const hidden = links.filter(l => selected.has(l.url) && !matches(l))
  const toggle = (url: string, shift: boolean) => {
    const from = anchor.current ? visible.indexOf(anchor.current) : -1
    const to = visible.indexOf(url)
    anchor.current = url
    const range = shift && from >= 0 ? visible.slice(Math.min(from, to), Math.max(from, to) + 1) : [url]
    if (!selected.has(url) && range.filter((item) => !selected.has(item)).length > MAX_LINKS_PER_FETCH - selected.size) toast({ tone: 'warn', title: t('sources.links.limit', { count: MAX_LINKS_PER_FETCH }) })
    setSelected(prev => {
      const next = new Set(prev)
      for (const item of range) {
        if (prev.has(url)) next.delete(item)
        else if (next.size < MAX_LINKS_PER_FETCH) next.add(item)
      }
      return next
    })
  }
  const fetchSelected = (urls: string[]) => {
    setBusy(true)
    void window.sinter.sources
      .fetchLinks(file, urls)
      .then((done) => {
        // R-SRC-05: what was fetched is no longer selected, so another click cannot fetch it twice; failures stay selected for a retry.
        // Only this request's links change: the others that were ticked (a single retry must not wipe them) stay ticked.
        const again = done.filter((r) => urls.includes(r.url) && (r.state === 'failed' || r.state === 'cancelled')).map((r) => r.url)
        setSelected((prev) => new Set([...[...prev].filter((u) => !urls.includes(u)), ...again]))
        return reload()
      })
      .catch(() => toast({ tone: 'warn', title: t('sources.links.fetchFailed') }))
      .finally(() => setBusy(false))
  }
  // The first links, in the order of the report, that have not been fetched yet; never more than one request may carry.
  // A link that ended in a way a second try will not change (saved, login wall, other site, too large) is not offered again.
  const settled = (r?: LinkResult) => !!r && (r.state === 'done' || r.state === 'login_required' || r.state === 'cross_site' || (r.state === 'failed' && r.detail === 'too_large'))
  const unfetched = links.filter((l) => !settled(results.get(l.url)) && matches(l)).map((l) => l.url)
  const firstBatch = unfetched.filter(url => !selected.has(url)).slice(0, MAX_LINKS_PER_FETCH - selected.size)

  return (
    <div className="h-full overflow-y-auto p-4 space-y-3" data-testid="links-view">
      <div className="flex items-baseline gap-3">
        <h2 className="text-title font-semibold text-fg">{t('sources.links.title')}</h2>
        <span className="font-mono-num text-meta text-fg-2">{file}</span>
      </div>
      <SourcePanel file={file} />
      <div className="p-3 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04] text-dense text-fg-body" data-testid="links-note">
        {results.size ? t('sources.links.fetchNote') : t('sources.links.noRequest')}
      </div>
      {links.length === 0 && <p className="text-meta text-fg-2">{t('sources.links.empty')}</p>}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('sources.links.filter')}>
          {(['all', 'web', 'pdf'] as const).map((k) => (
            <FilterPill key={k} pressed={kindFilter === k} onClick={() => (anchor.current = null, setKindFilter(k))}>
              {t(k === 'all' ? 'sources.links.filter_allKinds' : `sources.links.kind.${k}`)}
            </FilterPill>
          ))}
          <span className="w-px bg-line mx-1" aria-hidden />
          {(['all', 'todo', 'done', 'attention'] as const).map((k) => (
            <FilterPill key={k} pressed={stateFilter === k} onClick={() => (anchor.current = null, setStateFilter(k))}>
              {t(`sources.links.filter_${k}`)}
            </FilterPill>
          ))}
        </div>
      )}
      {links.length > 0 && !links.some(matches) && (
        <div className="p-3 text-meta text-fg-2 flex items-center gap-2" data-testid="links-no-match">
          {t('sources.links.noMatch')}
          <button type="button" className="l-btn l-btn-sm" onClick={() => (anchor.current = null, setKindFilter('all'), setStateFilter('all'))}>
            {t('sources.links.resetFilter')}
          </button>
        </div>
      )}
      <ul className="space-y-2">
        {links.filter((l) => matches(l)).map((l) => {
          const r = results.get(l.url)
          return (
            <li key={l.url} className="p-2.5 rounded-lg border border-line-subtle" data-testid="link-row">
              <div className="flex items-start gap-2">
              <label className="flex min-w-0 flex-1 items-start gap-2 select-none">
                <input type="checkbox" className="l-check mt-1" checked={selected.has(l.url)} disabled={busy || running || (!selected.has(l.url) && selected.size >= MAX_LINKS_PER_FETCH)} onChange={e => toggle(l.url, (e.nativeEvent as MouseEvent).shiftKey)} aria-label={l.url} />
                <span className="font-mono-num text-dense break-all flex-1">{l.url}</span>
              </label>
                <span className="flex shrink-0 gap-0.5">
                  <button type="button" className="l-btn !px-1.5" title={t('sources.links.openBrowser')} aria-label={`${t('sources.links.openBrowser')} ${l.url}`} onClick={(e) => (e.preventDefault(), openWeb(l.url))}>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    className="l-btn !px-1.5"
                    title={t('desk.copyLink')}
                    aria-label={`${t('desk.copyLink')} ${l.url}`}
                    onClick={(e) => (
                      e.preventDefault(),
                      void navigator.clipboard.writeText(l.url).then(
                        () => toast({ tone: 'success', title: t('desk.linkCopied') }),
                        () => toast({ tone: 'warn', title: t('chat.copyFailed') })
                      )
                    )}
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </span>
              </div>
              <div className="ml-6 mt-1 text-meta text-fg-2">
                {t(`sources.links.kind.${l.kind}`)}
                {l.places.length > 0 && ` · ${t('sources.links.appearsAt')} ${l.places.map((p) => t(`sources.links.place.${p.type}`, { index: p.index })).join(' · ')}`}
                {l.places.length > 2 && ` · ${t('sources.links.merged', { count: l.places.length })}`}
                {l.places.length === 0 && ` · ${t('sources.links.newCandidate')}`}
              </div>
              {r && (
                <div className="ml-6 mt-1 flex flex-wrap items-center gap-2 text-meta" data-testid="link-state">
                  <span className="text-fg">
                    {r.state === 'failed' && r.detail === 'too_large' ? t('sources.links.tooLarge', { mb: MAX_LINK_BYTES / 1024 / 1024 }) : t(`sources.links.state.${r.state}`, { detail: r.detail ?? '' })}
                  </span>
                  {r.state === 'login_required' && (
                    <button className="l-btn l-btn-subtle h-6 px-2" onClick={() => openWeb(l.url)}>
                      {t('sources.links.openBrowser')}
                    </button>
                  )}
                  {r.state === 'failed' && r.detail === 'too_large' && (
                    <button className="l-btn l-btn-subtle h-6 px-2" onClick={() => openWeb(l.url)}>
                      {t('sources.links.openBrowser')}
                    </button>
                  )}
                  {(r.state === 'cancelled' || (r.state === 'failed' && r.detail !== 'too_large')) && (
                    <button className="l-btn l-btn-subtle h-6 px-2" disabled={busy || running} onClick={() => fetchSelected([l.url])}>
                      {t('sources.links.retry')}
                    </button>
                  )}
                  {r.saved && <span className="font-mono-num text-fg-2">{r.saved}</span>}
                  {r.state === 'done' && r.saved && <SavedActions file={r.saved} />}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="sticky bottom-0 -mx-4 px-4 py-2 flex flex-wrap items-center gap-3 text-meta text-fg-2 bg-canvas border-t border-line-subtle">
        <span>{t('sources.links.limits')}</span>
        {hidden.length > 0 && (
          <span className="text-review" data-testid="links-hidden-selected">
            {t('sources.links.hiddenSelected', { count: hidden.length })}
            <button className="l-btn l-btn-sm" onClick={() => { anchor.current = null; setKindFilter('all'); setStateFilter('all') }}>{t('resetFilters')}</button>
            <button className="l-btn l-btn-sm" onClick={() => { anchor.current = null; setSelected(new Set(visible.filter(url => selected.has(url)))) }}>{t('clearHidden')}</button>
          </span>
        )}
        <span className="flex-1" />
        <button className="l-btn l-btn-subtle h-7 px-3" disabled={busy || running || !firstBatch.length} onClick={() => setSelected(new Set([...selected, ...firstBatch]))}>
          {t('sources.links.selectFirst', { count: firstBatch.length })}
        </button>
        <button className="l-btn l-btn-subtle h-7 px-3" disabled={busy || running || !selected.size} onClick={() => setSelected(new Set())}>
          {t('sources.links.clear')}
        </button>
        {running && (
          <button
            className="l-btn l-btn-subtle h-7 px-3"
            disabled={cancelling}
            onClick={() => {
              setCancelling(true)
              window.sinter.sources
                .cancelLinks(file)
                .catch(() => toast({ tone: 'warn', title: t('sources.links.cancelFailed') }))
                .finally(() => setCancelling(false))
            }}
          >
            {t('sources.links.cancel')}
          </button>
        )}
        <button className="l-btn h-7 px-3" disabled={!selected.size || busy || running} onClick={() => fetchSelected([...selected])}>
          {selected.size ? t('sources.links.fetchN', { count: selected.size }) : t('sources.links.fetch')}
        </button>
      </div>
    </div>
  )
}

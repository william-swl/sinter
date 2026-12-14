import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_LINK_BYTES, MAX_LINKS_PER_FETCH, type LinkCandidate, type LinkResult } from '../../shared/sources'
import { openWeb } from '../browser/BrowserTab'
import { toast } from '../store/toasts'
import { SourcePanel } from './SourcePanel'

/** R-SRC-04 / R-SRC-05: links found in a report. Nothing is requested until some are selected and fetched. */
export function LinksView({ file }: { file: string }) {
  const { t } = useTranslation()
  const [links, setLinks] = useState<LinkCandidate[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<Map<string, LinkResult>>(new Map())
  const [busy, setBusy] = useState(false)

  const reload = () => window.sinter.sources.links(file).then(setLinks)
  useEffect(() => {
    let live = true
    void window.sinter.sources.links(file).then((l) => live && setLinks(l))
    const off = window.sinter.on('sources:linksProgress', (p) => {
      if (p.file !== file) return
      setResults(new Map(p.results.map((r) => [r.url, r])))
      if (p.results.some((r) => r.state === 'cross_site')) void window.sinter.sources.links(file).then((l) => live && setLinks(l))
    })
    return () => {
      live = false
      off()
    }
  }, [file])

  const running = useMemo(() => [...results.values()].some((r) => r.state === 'queued' || r.state === 'fetching'), [results])
  if (!links) return null
  const toggle = (url: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(url)) next.delete(url)
      else next.add(url)
      return next
    })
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
  const unfetched = links.filter((l) => results.get(l.url)?.state !== 'done').map((l) => l.url)
  const firstBatch = unfetched.slice(0, MAX_LINKS_PER_FETCH)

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
      <ul className="space-y-2">
        {links.map((l) => {
          const r = results.get(l.url)
          return (
            <li key={l.url} className="p-2.5 rounded-lg border border-line-subtle" data-testid="link-row">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="l-check mt-1" checked={selected.has(l.url)} disabled={running || (!selected.has(l.url) && selected.size >= MAX_LINKS_PER_FETCH)} onChange={() => toggle(l.url)} aria-label={l.url} />
                <span className="font-mono-num text-dense break-all">{l.url}</span>
              </label>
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
                    <button className="l-btn l-btn-subtle h-6 px-2" onClick={() => fetchSelected([l.url])}>
                      {t('sources.links.retry')}
                    </button>
                  )}
                  {r.saved && <span className="font-mono-num text-fg-2">{r.saved}</span>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex items-center gap-3 text-meta text-fg-2">
        <span>{t('sources.links.limits')}</span>
        <span className="flex-1" />
        <button className="l-btn l-btn-subtle h-7 px-3" disabled={running || !firstBatch.length} onClick={() => setSelected(new Set(firstBatch))}>
          {t('sources.links.selectFirst', { count: firstBatch.length })}
        </button>
        <button className="l-btn l-btn-subtle h-7 px-3" disabled={running || !selected.size} onClick={() => setSelected(new Set())}>
          {t('sources.links.clear')}
        </button>
        {running && (
          <button className="l-btn l-btn-subtle h-7 px-3" onClick={() => void window.sinter.sources.cancelLinks()}>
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

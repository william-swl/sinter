import { CircleAlert, FileSearch, RotateCw, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SourceOutline, SourcePassage } from '../../shared/workspace'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useFindHighlight } from '../ui/highlight'
import { SourcePanel } from './SourcePanel'
import { parseSourceTabId, sourceTabTitle } from './tab'

function RiskList({ risk }: { risk: string[] }) {
  const { t } = useTranslation()
  if (!risk.length) return null
  return (
    <div className="mt-4 flex flex-wrap gap-1.5" data-testid="source-risk">
      {risk.map((r) => (
        <span key={r} className="px-2 py-0.5 rounded-full border border-review/40 bg-review/10 text-meta text-review">
          {t(`source.risk.${r}`, { defaultValue: r })}
        </span>
      ))}
    </div>
  )
}

/** R-ING-17: split a chunk's Markdown rows into cells; `\|` stays inside its cell. */
export function parseSheetRows(text: string): string[][] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.slice(1, line.endsWith('|') ? -1 : undefined).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')))
    .filter((cells) => !cells.every((c) => /^-+$/.test(c)))
}

function SheetGrid({ text }: { text: string }) {
  const rows = parseSheetRows(text)
  const [head, body] = rows[0]?.[0] === '#' ? [rows[0], rows.slice(1)] : [null, rows]
  return (
    <div className="mt-6 overflow-x-auto" data-testid="source-grid" data-hscroll tabIndex={0}>
      <table className="w-full border-collapse text-dense font-mono-num">
        {head && (
          <thead>
            <tr>
              {head.map((c, i) => (
                <th key={i} className="px-2 py-1 border border-line-subtle bg-sidebar text-left font-medium text-fg-2">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((r, i) => (
            <tr key={i} className="bg-accent/20">
              {r.map((c, j) => (
                <td key={j} className={`px-2 py-1 border border-line-subtle text-fg align-top ${j === 0 ? 'text-fg-2' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** R-ING-21: shown when risky slides were not read visually; offers the PDF route and, when it can help, a retry. */
function RenderBanner({ passage }: { passage: SourcePassage }) {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  const problem = passage.render
  const run = async (job: () => Promise<unknown>, failed: string) => {
    if (busy) return
    setBusy(true)
    try {
      await job()
    } catch {
      toast({ tone: 'warn', title: failed })
    } finally {
      setBusy(false)
    }
  }
  if (!problem || dismissed) return null
  return (
    <div className="mt-4 p-3 rounded-lg border-l-[3px] border-exploring bg-ink/[0.04]" role="status" data-testid="render-banner">
      <div className="text-dense text-fg-body leading-snug">
        {t('render.summary', { pages: problem.pages.join(', ') })} {t(`render.cause.${problem.cause}`, { pdf_pages: problem.pdf_pages, slides: problem.slides })}
      </div>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-meta">
        <span className="text-fg-3">{t('render.affected')}</span>
        <span className="font-mono-num text-fg-2">{problem.pages.join(', ')}</span>
        <span className="text-fg-3">{t('render.available')}</span>
        <span className="text-fg-2">{t('render.availableBody')}</span>
        <span className="text-fg-3">{t('render.unavailable')}</span>
        <span className="text-fg-2">{t('render.unavailableBody')}</span>
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" className="l-btn h-6 px-2 text-meta" disabled={busy} onClick={() => void run(() => window.sinter.ingest.pick(), t('source.importFailed'))}>
          {t('render.addPdf')}
        </button>
        {(problem.cause === 'timeout' || problem.cause === 'failed') && (
          <button
            type="button"
            className="l-btn l-btn-subtle h-6 px-2 text-meta"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await window.sinter.ingest.reingest(passage.source)
                toast({ tone: 'success', title: t('source.reingestQueued'), detail: passage.source })
              }, t('source.reingestFailed'))
            }
          >
            {t('render.retry')}
          </button>
        )}
        <button type="button" className="l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => setDismissed(true)}>
          {t('render.dismiss')}
        </button>
      </div>
    </div>
  )
}

/** R-ING-26: previous / next fragment, the fragment's place in the file, and a jump to any section. */
export function Stepper({ outline, chunkId, go }: { outline: SourceOutline; chunkId: string; go: (id: string) => void }) {
  const { t } = useTranslation()
  const index = outline.chunks.findIndex((c) => c.id === chunkId)
  const current = outline.chunks[index]
  return (
    <span className="ml-auto flex items-center gap-1.5" data-testid="source-stepper">
      <select
        className="l-select !mt-0 !w-auto max-w-[200px] !py-0.5"
        aria-label={t('source.section')}
        value={current?.sectionId ?? ''}
        onChange={(e) => {
          const first = outline.chunks.find((c) => c.sectionId === e.target.value)
          if (first) go(first.id)
        }}
      >
        {outline.sections
          .filter((s) => outline.chunks.some((c) => c.sectionId === s.id))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
      </select>
      <button type="button" className="l-btn h-6 px-2 text-meta" disabled={index <= 0} onClick={() => go(outline.chunks[index - 1]!.id)}>
        {t('source.prev')}
      </button>
      <span className="font-mono-num text-fg-2" data-testid="source-position">
        {index >= 0 ? index + 1 : '–'} / {outline.chunks.length}
      </span>
      <button type="button" className="l-btn h-6 px-2 text-meta" disabled={index < 0 || index >= outline.chunks.length - 1} onClick={() => go(outline.chunks[index + 1]!.id)}>
        {t('source.next')}
      </button>
    </span>
  )
}

export function SourceView({ id }: { id: string }) {
  const { t } = useTranslation()
  const parsed = parseSourceTabId(id)
  const [passage, setPassage] = useState<SourcePassage | null>(null)
  // A fragment that cannot be read is remembered by its id, so stepping to another one starts clean.
  const [failedChunk, setFailedChunk] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  // Stepping through the source keeps the tab; the tab id only says where reading started.
  const [chunkId, setChunkId] = useState(parsed?.chunkId ?? '')
  const [outline, setOutline] = useState<SourceOutline | null>(null)
  const source = parsed?.source
  const root = useRef<HTMLDivElement>(null)
  const reader = useRef<HTMLDivElement>(null)
  // R-ING-26: each fragment starts at its top, and the keyboard can turn the page.
  useEffect(() => {
    reader.current?.scrollTo?.({ top: 0 })
  }, [chunkId, source])
  const ready = !!passage
  useFindHighlight(reader, ready, [passage?.text], id)
  useEffect(() => {
    // R-ING-26: the page takes the keyboard only when it is the tab being looked at and nobody is typing elsewhere (a split view or a tab opened behind must not steal the focus).
    const typing = document.activeElement?.closest('input, textarea, select, [contenteditable="true"]')
    if (ready && !typing && useLearning.getState().active?.id === id) root.current?.focus({ preventScroll: true })
  }, [source, ready, id])

  useEffect(() => {
    if (!source) return
    let live = true
    void window.sinter.source.outline(source).then((o) => live && setOutline(o))
    return () => {
      live = false
    }
  }, [source])

  useEffect(() => {
    if (!source) return
    let live = true
    window.sinter.source
      .read(source, chunkId)
      .then((p) => live && (setPassage(p), setFailedChunk(null)))
      .catch(() => live && setFailedChunk(chunkId))
    return () => {
      live = false
    }
  }, [source, chunkId, attempt])
  // The tab is named after the page being read, not the one it was opened at.
  const shownPage = passage?.page ?? null
  const shownSource = passage?.source
  useEffect(() => {
    if (shownSource) useLearning.setState({ retitle: { id, title: sourceTabTitle(shownSource, shownPage) } })
  }, [id, shownSource, shownPage])
  const failed = failedChunk === chunkId

  if (!parsed) {
    return (
      <div className="h-full grid place-items-center p-6 text-fg-2" data-testid="source-view">
        <div className="flex items-center gap-2">
          <CircleAlert className="w-4 h-4 text-danger" />
          {t('source.loadFailed')}
        </div>
      </div>
    )
  }
  if (failed) {
    // The stepper stays, so the next fragment is one click away from a fragment that will not open.
    return (
      <div className="h-full flex flex-col bg-canvas" data-testid="source-view">
        <div className="px-3.5 py-2 border-b border-line-subtle flex flex-wrap items-center gap-2 text-meta shrink-0">
          <span className="font-mono-num text-fg-body truncate" title={source}>
            {source}
          </span>
          {outline && outline.chunks.length > 1 && <Stepper outline={outline} chunkId={chunkId} go={setChunkId} />}
        </div>
        <div className="flex-1 grid place-items-center p-6 text-fg-2" role="alert">
          <div className="flex items-center gap-2">
            <CircleAlert className="w-4 h-4 text-danger" />
            {t('source.loadFailed')}
            <button type="button" className="l-btn l-btn-sm" onClick={() => (setFailedChunk(null), setAttempt((n) => n + 1))}>
              {t('desk.retry')}
            </button>
          </div>
        </div>
      </div>
    )
  }
  if (!passage) {
    return (
      <div className="h-full grid place-items-center p-6 text-fg-2" data-testid="source-view">
        {t('source.loading')}
      </div>
    )
  }

  const stale = passage.status !== 'valid'
  const reingest = async () => {
    setBusy(true)
    try {
      await window.sinter.ingest.reingest(passage.source)
      toast({ tone: 'success', title: t('source.reingestQueued'), detail: passage.source })
    } catch {
      toast({ tone: 'warn', title: t('source.reingestFailed'), detail: passage.source })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      ref={root}
      tabIndex={-1}
      className="h-full flex flex-col bg-canvas outline-none"
      data-testid="source-view"
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
        // Arrow keys inside a text box or a list keep their own meaning.
        if (e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable)) return
        // A table wider than the view scrolls sideways with the same keys.
        const wide = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-hscroll]') : null
        if (wide && wide.scrollWidth > wide.clientWidth) return
        const at = outline?.chunks.findIndex((c) => c.id === chunkId) ?? -1
        const next = outline?.chunks[at + (e.key === 'ArrowRight' ? 1 : -1)]
        if (!next) return
        e.preventDefault()
        setChunkId(next.id)
      }}
    >
      <div className="px-3.5 py-2 border-b border-line-subtle flex flex-wrap items-center gap-2 text-meta shrink-0 bg-ink/[0.015]">
        <FileSearch className="w-3.5 h-3.5 text-accent-fg" />
        <span className="font-mono-num text-fg-body truncate" title={passage.source}>
          {passage.source}
        </span>
        {passage.page !== null && (
          <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-2">{passage.extraction === 'pptx' ? t('source.slide', { n: passage.page }) : `p.${passage.page}`}</span>
        )}
        {passage.range !== null && <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-2 font-mono-num">{passage.range}</span>}
        <span className="px-1.5 py-0.5 rounded bg-ink/5 border border-ink/10 text-fg-2">{t(`source.extraction.${passage.extraction}`)}</span>
        {outline && outline.chunks.length > 1 && <Stepper outline={outline} chunkId={chunkId} go={setChunkId} />}
        {!stale && (
          <span className={`inline-flex items-center gap-1 text-mastered ${outline && outline.chunks.length > 1 ? '' : 'ml-auto'}`}>
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('source.verified')}
          </span>
        )}
      </div>

      <div ref={reader} className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-[760px] mx-auto">
          <div className="text-meta text-fg-2">{passage.sectionTitle || t('source.untitledSection')}</div>
          <h1 className="mt-1 text-display leading-tight font-semibold text-fg">{passage.title}</h1>
          <div className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-meta">
            <span className="text-fg-3">{t('source.anchor')}</span>
            <span className="font-mono-num text-fg-2 break-all">{passage.anchor}</span>
            <span className="text-fg-3">{t('source.fingerprint')}</span>
            <span className="font-mono-num text-fg-2">{passage.fingerprint || '—'}</span>
          </div>

          {stale && (
            <div className="mt-4 p-3 rounded-lg border border-review/40 bg-review/10" role="alert" data-testid="source-stale">
              <div className="flex items-start gap-2">
                <CircleAlert className="w-4 h-4 text-review shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-ui font-medium text-fg">{t(`source.status.${passage.status}.title`)}</div>
                  <div className="mt-0.5 text-dense text-fg-2 leading-snug">{t(`source.status.${passage.status}.body`)}</div>
                  {passage.status !== 'source_missing' && (
                    <button type="button" className="mt-2 l-btn l-btn-subtle h-6 px-2 text-meta" onClick={() => void reingest()} disabled={busy}>
                      <RotateCw className="w-3 h-3" />
                      {t('source.reingest')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <SourcePanel file={passage.source} />
          <RenderBanner passage={passage} />
          {passage.extraction === 'xlsx' && passage.text ? (
            <SheetGrid text={passage.text} />
          ) : (
            <article className="mt-6 text-body leading-[1.8] text-fg-body whitespace-pre-wrap select-text" data-testid="source-text">
              {passage.before && <span className="text-fg-3">…{passage.before}</span>}
              {stale ? (
                <span className="text-fg-body">{passage.text}</span>
              ) : (
                <mark className="bg-accent/20 text-fg rounded-sm px-0.5">{passage.text}</mark>
              )}
              {passage.after && <span className="text-fg-3">{passage.after}…</span>}
            </article>
          )}
          <RiskList risk={passage.risk} />
        </div>
      </div>
    </div>
  )
}

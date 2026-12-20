import { ChevronDown, CircleAlert, Copy, CornerDownRight, FilePlus, FileSearch, MessageSquarePlus, RotateCw, Scale, ShieldCheck } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_MANUAL_SOURCES, type SourceOutline, type SourcePassage } from '../../shared/workspace'
import { useClaimDraft } from '../claims/draft'
import { useNewConcept } from '../store/newConcept'
import { SelectionBar, type BarAction } from '../ui/SelectionBar'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { useFindHighlight } from '../ui/highlight'
import { SourcePanel } from './SourcePanel'
import { parseSourceTabId, sourceTabTitle } from './tab'
import { reportImport } from '../shell/imports'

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
  const { t } = useTranslation()
  const rows = parseSheetRows(text)
  const [head, body] = rows[0]?.[0] === '#' ? [rows[0], rows.slice(1)] : [null, rows]
  return (
    <div className="mt-6 overflow-x-auto" data-testid="source-grid" data-hscroll tabIndex={0} role="region" aria-label={t('source.sheetGrid')}>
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
            <tr key={i} className="odd:bg-ink/[0.02] even:bg-ink/[0.05]">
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
        <button type="button" className="l-btn h-6 px-2 text-meta" disabled={busy} onClick={() => void run(() => window.sinter.ingest.pick().then(reportImport), t('source.importFailed'))}>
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

/** R-ING-26: "Previous section / Next section", where the reader is in the file (section, page), and a contents list to jump anywhere. */
export function Stepper({ outline, chunkId, go }: { outline: SourceOutline; chunkId: string; go: (id: string) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const [filter, setFilter] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  // Escape or choosing an entry hands the focus back to the button; a click elsewhere leaves it where that click put it.
  const closeList = (restoreFocus = true) => { setOpen(false); setFilter(''); if (restoreFocus) trigger.current?.focus() }
  const index = outline.chunks.findIndex((c) => c.id === chunkId)
  const current = outline.chunks[index]
  const needle = filter.toLowerCase()
  const sectionTitle = useMemo(() => new Map(outline.sections.map((s) => [s.id, s.title])), [outline])
  const matches = outline.chunks
    .map((c, i) => ({ c, i }))
    .filter(({ c, i }) => !needle || [i + 1, c.page, c.id, sectionTitle.get(c.sectionId)].join(' ').toLowerCase().includes(needle))
  // The contents list opens on the fragment being read.
  useEffect(() => {
    if (!open) return
    // A long list opens on its filter box, a short one on the fragment being read.
    if (search.current) return search.current.focus()
    const selected = box.current?.querySelector<HTMLElement>('[aria-selected=true]') ?? box.current?.querySelector<HTMLElement>('[role=option]')
    selected?.scrollIntoView?.({ block: 'center' })
    selected?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) closeList(e instanceof KeyboardEvent)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open])
  return (
    <span ref={box} className="relative flex items-center gap-1.5" data-testid="source-stepper">
      <button type="button" className="l-btn h-6 px-2 text-meta" disabled={index <= 0} onClick={() => go(outline.chunks[index - 1]!.id)}>
        {t('source.prev')}
      </button>
      <button type="button" className="l-btn h-6 px-2 text-meta font-mono-num gap-1" aria-expanded={open} aria-haspopup="listbox" title={t('source.contents')} ref={trigger} onClick={() => open ? closeList() : setOpen(true)} data-testid="source-position">
        {t('source.position', { n: index >= 0 ? index + 1 : '–', total: outline.chunks.length })}
        {current?.page ? ` · ${t('chat.pageN', { n: current.page })}` : ''}
        <ChevronDown className="w-3 h-3" />
      </button>
      <button type="button" className="l-btn h-6 px-2 text-meta" disabled={index < 0 || index >= outline.chunks.length - 1} onClick={() => go(outline.chunks[index + 1]!.id)}>
        {t('source.next')}
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={t('source.contents')}
          onKeyDown={(e) => {
            if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key) || (e.target instanceof HTMLInputElement && e.key !== 'ArrowDown')) return
            const items = [...(box.current?.querySelectorAll<HTMLElement>('[role=option]') ?? [])]
            e.preventDefault()
            const at = items.indexOf(document.activeElement as HTMLElement)
            // Up from the first entry goes back to the filter box that sits above them.
            if (e.key === 'ArrowUp' && at <= 0 && search.current) return search.current.focus()
            items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
          }}
          className="absolute left-0 top-8 z-30 w-72 max-h-[50vh] overflow-y-auto p-1 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]">
          {outline.chunks.length > 15 && (
            <input
              ref={search}
              className="l-input"
              value={filter}
              aria-label={t('left.filter')}
              placeholder={t('left.filter')}
              onChange={e => setFilter(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || !matches.length) return
                e.preventDefault()
                closeList()
                go(matches[0]!.c.id)
              }}
            />
          )}
          {!matches.length && (
            <p role="status" className="m-0 px-2 py-1.5 text-meta text-fg-3" data-testid="source-nomatch">
              {t('left.noMatch', { query: filter })}{' '}
              <button type="button" className="underline" onClick={() => (setFilter(''), search.current?.focus())}>
                {t('left.clearFilter')}
              </button>
            </p>
          )}
          {matches.map(({ c, i }) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={c.id === chunkId}
              className="l-row w-full text-left aria-selected:bg-[var(--bg-selected)]"
              onClick={() => (closeList(), go(c.id))}
            >
              <span className="font-mono-num text-xs text-fg-3 w-6 shrink-0">{i + 1}</span>
              <span className="truncate flex-1">{sectionTitle.get(c.sectionId) || t('source.untitledSection')}</span>
              {c.page ? <span className="text-xs text-fg-3 shrink-0">{t('chat.pageN', { n: c.page })}</span> : null}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

/** The checks behind "verified": where the fragment sits in the file and what it was compared with. Kept out of the way until asked for. */
function VerifyBadge({ passage, stale }: { passage: SourcePassage; stale: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const badge = useRef<HTMLButtonElement>(null)
  // The card is kept inside the window whichever side of it the badge sits.
  useLayoutEffect(() => {
    const el = card.current
    if (!open || !el) return
    el.style.marginLeft = ''
    const r = el.getBoundingClientRect()
    const dx = r.left < 8 ? 8 - r.left : r.right > window.innerWidth - 8 ? window.innerWidth - 8 - r.right : 0
    if (dx) el.style.marginLeft = `${dx}px`
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        setOpen(false)
        badge.current?.focus()
      } else if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', away)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', away)
    }
  }, [open])
  return (
    <span ref={box} className="relative">
      <button
        ref={badge}
        type="button"
        className={`inline-flex items-center gap-1 px-1.5 h-6 rounded-full border text-meta ${stale ? 'border-review/50 text-review' : 'border-mastered/40 text-mastered'}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="source-badge"
        onClick={() => setOpen((o) => !o)}
      >
        {stale ? <CircleAlert className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
        {stale ? t('source.notVerified') : t('source.verified')}
      </button>
      {open && (
        <div ref={card} role="dialog" aria-label={t('source.details')} className="absolute right-0 top-8 z-30 w-72 p-2.5 rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)] text-meta select-text" data-testid="source-details">
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <span className="text-fg-3">{t('source.anchor')}</span>
            <span className="font-mono-num text-fg-2 break-all">{passage.anchor}</span>
            <span className="text-fg-3">{t('source.fingerprint')}</span>
            <span className="font-mono-num text-fg-2">{passage.fingerprint || '—'}</span>
            <span className="text-fg-3">{t('source.extractionLabel')}</span>
            <span className="text-fg-2">{t(`source.extraction.${passage.extraction}`)}</span>
            {passage.range !== null && (
              <>
                <span className="text-fg-3">{t('source.rangeLabel')}</span>
                <span className="font-mono-num text-fg-2">{passage.range}</span>
              </>
            )}
          </div>
        </div>
      )}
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
  const [outlineFailed, setOutlineFailed] = useState(false)
  const [outline, setOutline] = useState<SourceOutline | null>(null)
  // The same view reused for another tab id starts at that tab's fragment.
  const [seenId, setSeenId] = useState(id)
  if (seenId !== id) {
    setSeenId(id)
    setChunkId(parsed?.chunkId ?? '')
    setFailedChunk(null)
    setOutlineFailed(false)
    // The previous source's outline must not be stepped through while this one's is on its way.
    setOutline(null)
  }
  const [outlineTry, setOutlineTry] = useState(0)
  // One press at a time: a second one while the first is still making a conversation would make another.
  const [bringing, setBringing] = useState(false)
  const source = parsed?.source
  const chatTarget = useLearning((s) => (s.lastChat ? s.sessions[s.lastChat] : undefined))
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
    void Promise.resolve(window.sinter.source.outline(source)).then(
      (o) => live && (setOutline(o), setOutlineFailed(false)),
      () => live && setOutlineFailed(true)
    )
    return () => {
      live = false
    }
  }, [source, outlineTry])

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

  // The old text stays, dimmed, while another fragment or another source is being read.
  const loadingOther = passage.source !== source || passage.chunkId !== chunkId
  const stale = passage.status !== 'valid'
  const displayName = (outline?.title || passage.source.split('/').pop() || passage.source).trim()
  const barActions: BarAction[] = [
    {
      key: 'queue',
      label: t('chat.queueSelection'),
      icon: CornerDownRight,
      run: async (text) => {
        try {
          const item = await window.sinter.queue.add(text.slice(0, 500))
          toast({ tone: 'success', title: t('queue.added'), detail: item.question })
        } catch {
          toast({ tone: 'warn', title: t('chat.queueFailed') })
          return false
        }
      }
    },
    { key: 'claim', label: t('claims.draft.action'), icon: Scale, run: (text) => useClaimDraft.getState().open({ origin: 'selection', text: text.slice(0, 8000) }) },
    {
      key: 'copy',
      label: t('chat.copy'),
      icon: Copy,
      run: async (text) => {
        try {
          await navigator.clipboard.writeText(text)
        } catch {
          toast({ tone: 'warn', title: t('chat.copyFailed') })
          return false
        }
      }
    }
  ]
  /** Hand this passage to the conversation looked at last: it is added to the passages that session reads from. */
  const bringToChat = async () => {
    if (bringing) return
    setBringing(true)
    try {
      await bringToChatNow()
    } finally {
      setBringing(false)
    }
  }
  const bringToChatNow = async () => {
    const chat = useLearning.getState().lastChat
    const target = chat ? useLearning.getState().sessions[chat] : undefined
    if (!chat || !target) {
      // No conversation to add to: one is started for this passage, with it already attached.
      let made: { id: string; title: string } | undefined
      try {
        const item = await window.sinter.queue.add(passage.title || displayName)
        made = await window.sinter.queue.explore(item.id)
        await window.sinter.session.setSources(made.id, [{ source: passage.source, chunkId: passage.chunkId }], false)
        await useLearning.getState().openSession(made.id)
        toast({ tone: 'success', title: t('source.addedToChat', { chat: made.title }) })
      } catch (e) {
        // The conversation exists even when the passage could not be attached: it is opened, and the toast says what is missing.
        if (made) void useLearning.getState().openSession(made.id).catch(() => {})
        const created = made
        toast({
          tone: 'warn',
          title: t(created ? 'chat.sourcesFailed' : 'source.newChatFailed'),
          detail: (e as Error).message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''),
          ...(created ? { action: { label: t('desk.retry'), run: () => void window.sinter.session.setSources(created.id, [{ source: passage.source, chunkId: passage.chunkId }], false).catch(() => toast({ tone: 'warn', title: t('chat.sourcesFailed') })) } } : {})
        })
      }
      return
    }
    const manual = target.context.routed.filter((r) => r.manual).map((r) => ({ source: r.source, chunkId: r.chunkId }))
    if (manual.some((m) => m.source === passage.source && m.chunkId === passage.chunkId)) return toast({ tone: 'success', title: t('source.alreadyInChat', { chat: target.title }) })
    if (manual.length >= MAX_MANUAL_SOURCES) return toast({ tone: 'warn', title: t('chat.limitReached') })
    try {
      await window.sinter.session.setSources(chat, [...manual, { source: passage.source, chunkId: passage.chunkId }], false)
      toast({ tone: 'success', title: t('source.addedToChat', { chat: target.title }), action: { label: t('source.openChat'), run: () => void useLearning.getState().openSession(chat) } })
    } catch {
      toast({ tone: 'warn', title: t('chat.sourcesFailed'), action: { label: t('desk.retry'), run: () => void bringToChat() } })
    }
  }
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
        if (e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || e.target.closest('[role=listbox]'))) return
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
      <div className="px-3.5 py-2 border-b border-line-subtle flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta shrink-0 bg-ink/[0.015]">
        <FileSearch className="w-3.5 h-3.5 text-accent-fg shrink-0" />
        <span className="min-w-0 truncate text-ui font-medium text-fg" title={passage.source}>
          {displayName}
        </span>
        <span className="text-fg-2 truncate" data-testid="source-place">
          {[passage.sectionTitle, passage.page !== null ? (passage.extraction === 'pptx' ? t('source.slide', { n: passage.page }) : t('chat.pageN', { n: passage.page })) : null, passage.range].filter(Boolean).join(' · ')}
        </span>
        <span className="flex-1" />
        <VerifyBadge passage={passage} stale={stale} />
        <button type="button" className="l-btn h-6 px-2 text-meta" title={t('source.createConceptTip')} onClick={() => useNewConcept.getState().show('root', { title: displayName.replace(/\.[a-z0-9]+$/i, ''), related: [passage.source] })}>
          <FilePlus className="w-3 h-3" />
          {t('source.createConcept')}
        </button>
        <button type="button" className="l-btn h-6 px-2 text-meta" title={chatTarget ? t('source.bringToChatTo', { chat: chatTarget.title }) : t('source.bringToNewChatTip')} disabled={bringing} aria-busy={bringing} onClick={() => void bringToChat()}>
          <MessageSquarePlus className="w-3 h-3" />
          {t(chatTarget ? 'source.bringToChat' : 'source.bringToNewChat')}
        </button>
        {outline && outline.chunks.length > 1 && (
          <div className="basis-full flex items-center">
            <Stepper outline={outline} chunkId={chunkId} go={setChunkId} />
          </div>
        )}
        {!outline && outlineFailed && (
          <p role="alert" className="basis-full m-0 text-danger">
            {t('chat.outlineFailed')}{' '}
            <button type="button" className="underline" onClick={() => (setOutlineFailed(false), setOutlineTry((n) => n + 1))}>
              {t('desk.retry')}
            </button>
          </p>
        )}
      </div>

      {/* Stepping to another fragment keeps the page and dims the old text until the new one is there, instead of passing it off as the new one. */}
      <div ref={reader} aria-busy={loadingOther || undefined} className={`flex-1 overflow-y-auto px-4 sm:px-8 py-6 ${loadingOther ? 'opacity-50' : ''}`}>
        <div className="max-w-3xl mx-auto">
          <div className="text-meta text-fg-2">{passage.sectionTitle || t('source.untitledSection')}</div>
          <h1 className="mt-1 text-display leading-tight font-semibold text-fg">{passage.title}</h1>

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
          <RenderBanner key={`${passage.source}#${passage.chunkId}`} passage={passage} />
          {passage.extraction === 'xlsx' && passage.text ? (
            <SheetGrid text={passage.text} />
          ) : (
            <article className="mt-6 text-body leading-relaxed text-fg-body whitespace-pre-wrap select-text" data-testid="source-text" data-source="raw">
              {passage.before && <span className="source-fade-before">…{passage.before}</span>}
              {stale ? (
                <span className="text-fg-body">{passage.text}</span>
              ) : (
                <mark className="bg-accent/20 text-fg rounded-sm px-0.5">{passage.text}</mark>
              )}
              {passage.after && <span className="source-fade-after">{passage.after}…</span>}
            </article>
          )}
          <RiskList risk={passage.risk} />
        </div>
      </div>
      <SelectionBar scrollRef={reader} region='[data-source="raw"]' actions={barActions} />
    </div>
  )
}

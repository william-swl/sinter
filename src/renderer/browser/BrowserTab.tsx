import { ArrowLeft, ArrowRight, Copy, ExternalLink, MoreHorizontal, RotateCw, X } from 'lucide-react'
import { normalizeAddressInput } from '../../shared/address'
import { isMacPlatform } from '../../shared/shortcuts'
import { Switch } from '../ui/Switch'
import { useSearchEngine, setSearchEngine } from './engine'
import { SEARCH_ENGINES, type SearchEngine } from '../../shared/address'
import { openRawFile } from '../source/open'
import { useWorkspace } from '../store/workspace'
import { perFrame } from './frame'
import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useTranslation } from 'react-i18next'
import type { Action, BrowserUpdate } from '../../shared/browser'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import i18n from '../i18n'

/** What can cover the page's native view when it is open. */
const OVERLAY = '[role=dialog],[role=menu],[data-drop-indicator],[data-drag-preview],[aria-haspopup=menu][aria-expanded=true]'

export const usePage = create<{ id: string; url: string; state?: string }>(() => ({ id: '', url: '' }))
const pending = new Map<string, string>()
export const forgetPending = (id: string) => void pending.delete(id)
export function openWeb(url = '') {
  const id = 'web_' + crypto.randomUUID()
  if (url) pending.set(id, url)
  useLearning.getState().show({ id, data: 'browser', title: i18n.t('desk.browse') })
}
export function BrowserTab({ root, id, rename }: { root: string; id: string; rename: (title: string) => void }) {
  const { t, i18n } = useTranslation()
  const slot = useRef<HTMLDivElement>(null)
  const [address, edit] = useState(pending.get(id) ?? '')
  const [info, set] = useState<BrowserUpdate>({ id, auto: true })
  const [ingesting, setIngesting] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  // What the person typed in the address box stays until they send it or press Escape; a page that navigates in the background never overwrites it.
  const typed = useRef(false)
  // The address box was submitted; it is the page starting to load, not the sending, that hands the box back to the page's own address.
  const submitted = useRef(false)
  // The address last sent (after the box's text was turned into one), kept for a retry or the system browser when the page never loaded.
  const lastTarget = useRef('')
  const engine = useSearchEngine()
  const bar = useRef<HTMLFormElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [more, setMore] = useState(false)
  const menu = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!more) return
    const dismiss = (e: KeyboardEvent | PointerEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setMore(false)
    }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('pointerdown', dismiss)
    return () => {
      document.removeEventListener('keydown', dismiss)
      document.removeEventListener('pointerdown', dismiss)
    }
  }, [more])
  useEffect(() => {
    const el = bar.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(([entry]) => { const small = (entry?.contentRect.width ?? 999) < 560; setNarrow(small); if (!small) setMore(false) })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const addressBox = useRef<HTMLInputElement>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  // A stable callback ref: the menu takes the focus once, when it opens, not on every render.
  const focusFirst = useCallback((el: HTMLElement | null) => void el?.querySelector<HTMLElement>('select, [role=menuitem]:not(:disabled)')?.focus(), [])
  const updateTitle = useRef(rename)
  useEffect(() => {
    updateTitle.current = rename
  })
  const enginePicker = (
    <select className="l-select !mt-0 !w-auto max-w-28" aria-label={t('settings.searchEngineShort')} value={engine} onChange={e => setSearchEngine(e.target.value as SearchEngine)}>
      {(Object.keys(SEARCH_ENGINES) as SearchEngine[]).map(k => <option key={k} value={k}>{t(`settings.engine_${k}`)}</option>)}
    </select>
  )
  // The chat's "link page" button follows this page's state.
  useEffect(() => {
    if (usePage.getState().id === id) usePage.setState({ state: info.state })
  }, [id, info.state])
  const hidden = info.state === 'failed' || info.state === 'blocked'
  // What did not load: the address that failed, not the page that was showing before it.
  const failedTarget = info.state === 'failed' ? info.failedUrl || info.url : info.url
  // R-BRW-04: the half-minute fallback of a waiting Ingest button lives in a ref, so any answer, a new page or closing the tab can cancel it.
  const ingestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const finishIngest = () => {
    if (ingestTimer.current) clearTimeout(ingestTimer.current)
    ingestTimer.current = null
    setIngesting(false)
  }
  useEffect(() => () => void (ingestTimer.current && clearTimeout(ingestTimer.current)), [])
  // Moving within the same page (#anchor) is not a new page: the wait for its capture goes on.
  const base = info.url?.split('#')[0]
  useEffect(() => {
    if (ingestTimer.current) finishIngest()
  }, [base])
  // A page that failed to load, or is loading again (a reload of the same address), has nothing to capture: the button is free again at once, not after the half-minute wait.
  useEffect(() => {
    if ((info.state === 'failed' || info.state === 'loading') && ingestTimer.current) finishIngest()
  }, [info.state])
  /** Resolves true when main took the request, false (after telling the person) when it could not. */
  const FAILED: Partial<Record<Action['op'], string>> = { go: 'Go', back: 'Back', forward: 'Forward', reload: 'Reload', external: 'External', auto: 'Auto', ingest: 'Ingest', stop: 'Go' }
  const send = (op: Action['op'], extra: Partial<Action> = {}) =>
    window.sinter.browser({ id, root, op, ...extra }).then(
      () => true,
      () => (toast({ title: t(`desk.opFailed${FAILED[op] ?? 'Go'}`), tone: 'warn' }), false)
    )
  useEffect(() => {
    const off = window.sinter.on('browser:update', (e) => {
      if (e.id !== id) return
      if (e.open) return openWeb(e.open)
      if (e.shortcut) {
        // As a real key press would be: it bubbles, can be cancelled, and with Shift a letter is the capital one.
        const shift = e.shortcut.startsWith('shift+')
        const name = e.shortcut.split('+').at(-1)!
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: shift && /^[a-z]$/.test(name) ? name.toUpperCase() : name, bubbles: true, cancelable: true, [isMacPlatform() ? 'metaKey' : 'ctrlKey']: true, shiftKey: shift })
        )
        return
      }
      if (e.state === 'loading' && submitted.current) {
        submitted.current = false
        typed.current = false
      }
      if (e.notice === 'blocked') submitted.current = false
      if (e.notice) {
        // Only an answer to the capture (a saved document, or "cannot read") ends the wait; a queued selection or a download is someone else's news.
        if (e.notice === 'download' || e.notice === 'unreadable' || e.notice === 'privateAddress' || e.notice === 'emptyPage' || e.notice === 'documentTooLarge' || e.notice === 'downloadFailed' || e.notice === 'blocked') finishIngest()
        const file = e.file
        toast({
          tone: ['download', 'queued'].includes(e.notice) ? 'success' : e.notice === 'downloadFailed' ? 'error' : 'warn',
          title: i18n.t('desk.' + (e.notice === 'empty' ? 'emptySelection' : e.notice)),
          ...(e.notice === 'download' && file
            ? {
                detail: file.split('/').pop() ?? file,
                action: {
                  label: i18n.t('desk.openIngested'),
                  run: () => {
                    const raw = useWorkspace.getState().view?.raw.find((f) => f.file === file)
                    void openRawFile(file, raw?.name ?? file, { indexed: !!raw?.indexed, busy: useLearning.getState().ingest.some((i) => i.file === file), t: i18n.t })
                  }
                }
              }
            : {})
        })
        return
      }
      if (e.title) updateTitle.current(e.title)
      if (e.url) {
        if (!typed.current) edit(e.url)
        // Only the tab the person is in (or the one already named) speaks for "the page": in a split view the other browser stays quiet.
        const page = usePage.getState()
        if ((slot.current?.clientWidth && (useLearning.getState().active?.id === id || page.id === id)) || !page.id) usePage.setState({ id, url: e.url, state: e.state ?? (page.id === id ? page.state : undefined) })
      }
      // A page that is loading or loaded is no longer the one that failed.
      set((s) => ({ ...s, ...e, ...(e.state === 'loading' || e.state === 'ready' ? { failedUrl: undefined } : {}), ...(e.state === 'failed' && !e.failedUrl && lastTarget.current ? { failedUrl: lastTarget.current } : {}) }))
    })
    const request = (op: Action['op'], url?: string) => window.sinter.browser({ root, id, op, url, zh: i18n.language === 'zh' }).catch(() => {})
    void request('mount')
    if (!pending.get(id)) addressBox.current?.focus()
    const initial = pending.get(id)
    if (initial) {
      lastTarget.current = initial
      pending.delete(id)
      void request('go', initial)
    }
    return () => {
      off()
      if (usePage.getState().id === id) usePage.setState({ id: '', url: '', state: undefined })
      void request('close')
    }
  }, [id, root, i18n])
  useEffect(() => {
    const el = slot.current!
    let last = ''
    function sync() {
      const { x, y, width, height } = el.getBoundingClientRect()
      const rect = { x, y, width, height }
      if (width && height && info.url && usePage.getState().id !== id && useLearning.getState().active?.id === id)
        usePage.setState({ id, url: info.url, state: info.state })
      // With no page yet the native view stays out of the way, so the hint under it can be read.
      // A modal dialog or a drag always covers it; a popup elsewhere (a status card, a menu on the other side) only when it overlaps the page's slot.
      const covered = [...document.querySelectorAll<HTMLElement>(OVERLAY)].some((o) => {
        if (o.getAttribute('aria-modal') === 'true' || o.hasAttribute('data-drop-indicator') || o.hasAttribute('data-drag-preview')) return true
        // Something that is hidden, or has no size, covers nothing.
        const look = getComputedStyle(o)
        if (o.hidden || look.display === 'none' || look.visibility === 'hidden') return false
        const b = o.getBoundingClientRect()
        if (!b.width || !b.height) return false
        return b.left < x + width && b.right > x && b.top < y + height && b.bottom > y
      })
      const enabled = !hidden && !!info.url && !covered
      const next = JSON.stringify({ rect, enabled })
      if (next === last) return
      last = next
      void window.sinter.browser({ id, root, op: 'bounds', rect, enabled, zh: i18n.language === 'zh' }).catch(() => {})
    }
    // One measurement per frame, however many DOM changes arrive (streaming chat, drag previews).
    const frame = perFrame(sync)
    const observer = new ResizeObserver(frame.run)
    observer.observe(el)
    // Only a change that touches a popup (or one inside it) can change what covers the page; streaming text in the chat cannot.
    const mutations = new MutationObserver((records) => {
      const touches = (n: Node) => n instanceof Element && (n.matches(OVERLAY) || !!n.querySelector(OVERLAY))
      if (records.some((r) => (r.target instanceof Element && (r.target.closest(OVERLAY) || r.target.matches('[aria-haspopup=menu]'))) || [...r.addedNodes, ...r.removedNodes].some(touches))) frame.run()
    })
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'aria-expanded', 'aria-modal', 'data-drag-preview', 'data-drop-indicator', 'hidden'] })
    sync()
    return () => {
      frame.cancel()
      mutations.disconnect()
      observer.disconnect()
    }
  }, [id, root, hidden, info.url, info.state, i18n.language])
  return (
    <div className="h-full flex flex-col text-ui" onFocusCapture={() => usePage.setState({ id, url: info.url ?? '', state: info.state })}>
      <form
        ref={bar}
        className="relative p-2 flex gap-1 items-center border-b border-line"
        onSubmit={(e) => {
          e.preventDefault()
          if (!address.trim()) return
          submitted.current = true
          lastTarget.current = normalizeAddressInput(address, engine)
          void send('go', { url: lastTarget.current }).then((ok) => {
            if (!ok) submitted.current = false
          })
        }}
      >
        {(['back', 'forward'] as const).map((op) => {
          const Icon = op === 'back' ? ArrowLeft : ArrowRight
          return (
            <button
              key={op}
              type="button"
              className="l-btn !px-1.5"
              disabled={op === 'back' ? !info.canGoBack : !info.canGoForward}
              aria-label={t('desk.' + op)}
              title={t('desk.' + op)}
              onClick={() => void send(op)}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          )
        })}
        {info.state === 'loading' ? (
          <button type="button" className="l-btn !px-1.5" aria-label={t('desk.stopLoading')} title={t('desk.stopLoading')} onClick={() => void send('stop')}>
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button type="button" className="l-btn !px-1.5" disabled={!info.url || info.state === 'failed'} aria-label={t('desk.reloadPage')} title={t('desk.reloadPage')} onClick={() => void send('reload')}>
            <RotateCw className="w-3.5 h-3.5" />
          </button>
        )}
        {!narrow && info.url && enginePicker}
        <input
          ref={addressBox}
          aria-label={t('desk.address')}
          className="l-input !mt-0 flex-1 min-w-28"
          value={address}
          placeholder={t('desk.addressPlaceholderEngine', { engine: t(`settings.engine_${engine}`) })}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            typed.current = true
            edit(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !typed.current) return
            // Escape puts the page's own address back.
            typed.current = false
            edit(info.url ?? '')
            e.stopPropagation()
          }}
        />
        {!narrow && (
          <>
        <button
          type="button"
          className="l-btn !px-1.5"
          disabled={!(failedTarget || info.url)}
          title={t('desk.copyLink')}
          aria-label={t('desk.copyLink')}
          onClick={() =>
            void navigator.clipboard.writeText(failedTarget ?? '').then(
              () => toast({ tone: 'success', title: t('desk.linkCopied') }),
              () => toast({ tone: 'warn', title: t('chat.copyFailed') })
            )
          }
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="l-btn !px-1.5" disabled={!(failedTarget || info.url)} title={t('desk.openExternal')} aria-label={t('desk.openExternal')} onClick={() => void send('external', failedTarget ? { url: failedTarget } : {})}>
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
          </>
        )}
        {narrow && (
          <span ref={menu} className="relative">
            <button ref={moreButton} type="button" className="l-btn !px-1.5" aria-haspopup="menu" aria-expanded={more} aria-label={t('queue.more')} onClick={() => setMore((m) => !m)}>
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
            {more && (
              <div
                role="menu"
                ref={focusFirst}
                className="absolute right-0 top-8 z-30 min-w-44 p-1 rounded-lg soft-modal border border-line"
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setMore(false)
                    return moreButton.current?.focus()
                  }
                  // A search-engine list keeps its own arrow keys.
                  if (e.target instanceof HTMLSelectElement || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
                  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('select, [role=menuitem]:not(:disabled)')]
                  if (!items.length) return
                  e.preventDefault()
                  items[(items.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]!.focus()
                }}
              >
                {info.url && (
                  <label className="flex items-center justify-between gap-2 px-2 py-1 mb-1 border-b border-line-subtle text-meta text-fg-3">
                    <span>{t('settings.searchEngineShort')}</span>
                    <select className="l-select !mt-0 !w-auto max-w-28" value={engine} onChange={e => setSearchEngine(e.target.value as SearchEngine)}>
                      {(Object.keys(SEARCH_ENGINES) as SearchEngine[]).map(k => <option key={k} value={k}>{t(`settings.engine_${k}`)}</option>)}
                    </select>
                  </label>
                )}
                <button type="button" role="menuitem" className="l-row w-full text-left" disabled={!(failedTarget || info.url)} onClick={() => (setMore(false), moreButton.current?.focus(), void navigator.clipboard.writeText(failedTarget ?? '').then(() => toast({ tone: 'success', title: t('desk.linkCopied') })).catch(() => toast({ tone: 'warn', title: t('chat.copyFailed') })))}>
                  {t('desk.copyLink')}
                </button>
                <button type="button" role="menuitem" className="l-row w-full text-left" disabled={!(failedTarget || info.url)} onClick={() => (setMore(false), moreButton.current?.focus(), void send('external', failedTarget ? { url: failedTarget } : {}))}>
                  {t('desk.openExternal')}
                </button>
              </div>
            )}
          </span>
        )}
        <Switch
          label={t('desk.auto')}
          title={t('desk.autoTip')}
          checked={info.auto ?? true}
          disabled={autoBusy}
          onChange={(enabled) => {
            if (autoBusy) return
            setAutoBusy(true)
            set((s) => ({ ...s, auto: enabled }))
            // The switch goes back to what main still has if it could not take the change.
            void send('auto', { enabled }).then((ok) => {
              if (!ok) set((s) => ({ ...s, auto: !enabled }))
              setAutoBusy(false)
            })
          }}
        />
        <button
          type="button"
          className="l-btn px-2 text-accent-soft shrink-0"
          disabled={!info.url || ingesting || info.state === 'failed'}
          aria-busy={ingesting}
          onClick={() => {
            // One ingest at a time: the button waits for the answer (a notice) or, failing that, half a minute.
            setIngesting(true)
            ingestTimer.current = setTimeout(() => {
              finishIngest()
              toast({ tone: 'warn', title: t('desk.ingestTimeout') })
            }, 30_000)
            void send('ingest').then((ok) => ok || finishIngest())
          }}
        >
          {t(ingesting ? 'desk.ingesting' : 'desk.ingest')}
        </button>
        {info.state === 'loading' && <div className="progress-bar absolute left-0 right-0 bottom-0 h-0.5" role="progressbar" aria-label={t('desk.loading')} />}
      </form>
      <div ref={slot} className="flex-1 min-h-0 grid place-items-center">
        {hidden && (
          <div className="max-w-sm text-center p-4 rounded-xl border border-line bg-surface select-text" role="alert" data-testid="browser-error">
            <p className="m-0 font-medium text-fg">{t('desk.' + info.state)}</p>
            {(failedTarget || address) && <p className="m-0 mt-1 font-mono-num text-xs text-fg-3 break-all">{failedTarget || address}</p>}
            <div className="flex gap-2 justify-center mt-3">
              {/* A blocked address (not http or https) cannot be retried or opened elsewhere; only a failed load can. */}
              {info.state === 'blocked' && <button className="l-btn px-3" onClick={() => { set((s) => ({ ...s, state: undefined })); requestAnimationFrame(() => addressBox.current?.focus()) }}>{t('desk.editAddress')}</button>}
              {info.state === 'failed' && (
                <>
                  <button className="l-btn l-btn-primary px-3" onClick={() => void send('go', { url: failedTarget || lastTarget.current || normalizeAddressInput(address, engine) })}>
                    {t('desk.retry')}
                  </button>
                  {info.url && info.url !== failedTarget && (
                    <button className="l-btn px-3" onClick={() => void send('go', { url: info.url })}>
                      {t('desk.backToPage')}
                    </button>
                  )}
                  <button className="l-btn px-3" onClick={() => void send('external', { url: failedTarget || lastTarget.current || normalizeAddressInput(address, engine) })}>
                    {t('desk.openExternal')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {!hidden && !info.url && info.state !== 'loading' && (
          <div className="text-center">
            <p className="m-0 text-fg-3" data-testid="browser-blank">
              {t('desk.blankGuide')}
            </p>
            <label className="mt-2 inline-flex items-center gap-2 text-meta text-fg-2">
              {t('settings.searchEngineShort')}
              {enginePicker}
            </label>
          </div>
        )}
      </div>
    </div>
  )
}

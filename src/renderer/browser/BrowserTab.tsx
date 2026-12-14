import { isMacPlatform } from '../../shared/shortcuts'
import { perFrame } from './frame'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useTranslation } from 'react-i18next'
import type { Action, BrowserUpdate } from '../../shared/browser'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import i18n from '../i18n'

export const usePage = create<{ id: string; url: string }>(() => ({ id: '', url: '' }))
const pending = new Map<string, string>()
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
  const addressBox = useRef<HTMLInputElement>(null)
  const updateTitle = useRef(rename)
  useEffect(() => {
    updateTitle.current = rename
  })
  const hidden = info.state === 'failed' || info.state === 'blocked'
  // R-BRW-04: the half-minute fallback of a waiting Ingest button lives in a ref, so any answer, a new page or closing the tab can cancel it.
  const ingestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const finishIngest = () => {
    if (ingestTimer.current) clearTimeout(ingestTimer.current)
    ingestTimer.current = null
    setIngesting(false)
  }
  useEffect(() => () => void (ingestTimer.current && clearTimeout(ingestTimer.current)), [])
  useEffect(() => {
    if (ingestTimer.current) finishIngest()
  }, [info.url])
  /** Resolves true when main took the request, false (after telling the person) when it could not. */
  const FAILED: Partial<Record<Action['op'], string>> = { go: 'Go', back: 'Back', forward: 'Forward', reload: 'Reload', external: 'External', auto: 'Auto', ingest: 'Ingest' }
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
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: e.shortcut.split('+').at(-1), [isMacPlatform() ? 'metaKey' : 'ctrlKey']: true, shiftKey: e.shortcut.startsWith('shift+') })
        )
        return
      }
      if (e.notice) {
        // Only an answer to the capture (a saved document, or "cannot read") ends the wait; a queued selection or a download is someone else's news.
        if (e.notice === 'download' || e.notice === 'unreadable') finishIngest()
        toast({
          tone: ['download', 'queued'].includes(e.notice) ? 'success' : 'warn',
          title: i18n.t('desk.' + (e.notice === 'empty' ? 'emptySelection' : e.notice))
        })
        return
      }
      if (e.title) updateTitle.current(e.title)
      if (e.url) {
        if (!typed.current) edit(e.url)
        if (slot.current?.clientWidth || !usePage.getState().id) usePage.setState({ id, url: e.url })
      }
      set((s) => ({ ...s, ...e }))
    })
    const request = (op: Action['op'], url?: string) => window.sinter.browser({ root, id, op, url, zh: i18n.language === 'zh' }).catch(() => {})
    void request('mount')
    if (!pending.get(id)) addressBox.current?.focus()
    const initial = pending.get(id)
    if (initial) {
      pending.delete(id)
      void request('go', initial)
    }
    return () => {
      off()
      if (usePage.getState().id === id) usePage.setState({ id: '', url: '' })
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
        usePage.setState({ id, url: info.url })
      // With no page yet the native view stays out of the way, so the hint under it can be read.
      const enabled =
        !hidden &&
        !!info.url &&
        !document.querySelector('[role=dialog],[role=menu],[aria-haspopup=menu][aria-expanded=true],[data-drop-indicator],[data-drag-preview]')
      const next = JSON.stringify({ rect, enabled })
      if (next === last) return
      last = next
      void window.sinter.browser({ id, root, op: 'bounds', rect, enabled, zh: i18n.language === 'zh' }).catch(() => {})
    }
    // One measurement per frame, however many DOM changes arrive (streaming chat, drag previews).
    const frame = perFrame(sync)
    const observer = new ResizeObserver(frame.run)
    observer.observe(el)
    const mutations = new MutationObserver(frame.run)
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'aria-expanded', 'hidden'] })
    sync()
    return () => {
      frame.cancel()
      mutations.disconnect()
      observer.disconnect()
    }
  }, [id, root, hidden, info.url, i18n.language])
  return (
    <div className="h-full flex flex-col text-ui" onFocusCapture={() => usePage.setState({ id, url: info.url ?? '' })}>
      <form
        className="p-2 flex flex-wrap gap-1 items-center border-b border-line"
        onSubmit={(e) => {
          e.preventDefault()
          if (!address.trim()) return
          typed.current = false
          void send('go', { url: address })
        }}
      >
        {(['back', 'forward', 'reload'] as const).map((op, i) => (
          <button
            key={op}
            type="button"
            className="l-btn"
            disabled={op === 'back' ? !info.canGoBack : op === 'forward' ? !info.canGoForward : !info.url}
            aria-label={t(op === 'reload' ? 'desk.reloadPage' : 'desk.' + op)}
            title={t(op === 'reload' ? 'desk.reloadPage' : 'desk.' + op)}
            onClick={() => void send(op)}
          >
            {['←', '→', '↻'][i]}
          </button>
        ))}
        <input
          ref={addressBox}
          aria-label={t('desk.address')}
          className="l-input !mt-0 flex-1 min-w-28"
          value={address}
          placeholder={t('desk.address')}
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
        <button className="l-btn px-2" disabled={!address.trim()}>
          {t('desk.go')}
        </button>
        <button
          type="button"
          className="l-btn l-btn-sm"
          disabled={!info.url}
          title={t('desk.copyLink')}
          aria-label={t('desk.copyLink')}
          onClick={() =>
            void navigator.clipboard.writeText(info.url ?? '').then(
              () => toast({ tone: 'success', title: t('desk.linkCopied') }),
              () => toast({ tone: 'warn', title: t('chat.copyFailed') })
            )
          }
        >
          ⧉
        </button>
        <button type="button" className="l-btn l-btn-sm" disabled={!info.url} title={t('desk.openExternal')} aria-label={t('desk.openExternal')} onClick={() => void send('external')}>
          ↗
        </button>
        <label className="flex items-center gap-1 text-meta">
          <input
            type="checkbox"
            className="l-check"
            checked={info.auto ?? true}
            disabled={autoBusy}
            onChange={(e) => {
              if (autoBusy) return
              const enabled = e.target.checked
              setAutoBusy(true)
              set((s) => ({ ...s, auto: enabled }))
              // The box goes back to what main still has if it could not take the change.
              void send('auto', { enabled }).then((ok) => {
                if (!ok) set((s) => ({ ...s, auto: !enabled }))
                setAutoBusy(false)
              })
            }}
          />
          {t('desk.auto')}
        </label>
        <button
          type="button"
          className="l-btn px-2 text-accent-soft"
          disabled={!info.url || ingesting}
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
        {info.state === 'loading' && <span role="status">{t('desk.loading')}</span>}
      </form>
      <div ref={slot} className="flex-1 min-h-0 grid place-items-center">
        {hidden && (
          <div>
            {t('desk.' + info.state)}{' '}
            {/* A blocked address (not http or https) cannot be retried; only a failed load can. */}
            {info.state === 'failed' && (
              <button className="l-btn" onClick={() => void send('go', { url: info.url || address })}>
                {t('desk.retry')}
              </button>
            )}
          </div>
        )}
        {!hidden && !info.url && info.state !== 'loading' && <p className="m-0 text-fg-3" data-testid="browser-blank">{t('desk.blankGuide')}</p>}
      </div>
    </div>
  )
}

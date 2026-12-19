import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CacheStats } from '../../shared/workspace'
import { useLearning } from '../store/learning'

/** R-OBS-08: green from 80 %, amber from 50 %, red below; not judged before two recorded turns (turn one is a cold cache). */
export function cacheLevel(hit: number | null, turns: number): 'none' | 'good' | 'mid' | 'low' {
  if (hit === null || turns < 2) return 'none'
  return hit >= 0.8 ? 'good' : hit >= 0.5 ? 'mid' : 'low'
}

const DOT = { none: 'bg-blind', good: 'bg-mastered', mid: 'bg-exploring', low: 'bg-danger' } as const
const pct = (hit: number | null) => (hit === null ? '—' : `${Math.round(hit * 100)}%`)
const rate = (read: number, input: number) => (input > 0 ? read / input : null)

/** Status-bar item and detail popover for prompt-cache use (prototype `cache-status`). */
/** `placement` is the side the detail opens on: `top` above the button (default), `bottom` below it when there is no room above. */
export function CacheStatus({ placement = 'top' }: { placement?: 'top' | 'bottom' } = {}) {
  const { t } = useTranslation()
  const [stats, setStats] = useState<CacheStats | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const active = useLearning((s) => s.active)
  const sessionId = active?.data === 'chat' ? active.id : null

  /** Placed against the viewport, not the button: the right pane is narrower than the card and would clip its left edge. False when the button is out of view. */
  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect()
    if (!r) return true
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return false
    const width = Math.min(380, window.innerWidth - 16)
    const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8)
    setPos(placement === 'top' ? { left, width, bottom: window.innerHeight - r.top + 4 } : { left, width, top: r.bottom + 4 })
    return true
  }, [placement])
  const load = useCallback(() => {
    void window.sinter.cacheStats().then(setStats, () => {})
  }, [])
  useEffect(() => {
    load()
    // The bar shows this session's own numbers, which only change with the session.
    return window.sinter.on('session:changed', load)
  }, [load])
  useEffect(() => {
    if (!open) return
    load()
    // While the details are open, background work (ingest, compiling) changes the task totals without any session
    // changing, so those events refresh them too — at most about once a second, and not at all while the details are closed.
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        load()
      }, 800)
    }
    const offs = [window.sinter.on('compiler:changed', soon), window.sinter.on('ingest:changed', soon)]
    const close = (e: KeyboardEvent | MouseEvent) => {
      if (e instanceof KeyboardEvent) {
        // Another layer (a dialog, a menu) already took this Esc.
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      } else if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    // The window or any scrolling ancestor moving the button moves the card with it; out of sight, it closes.
    const follow = () => {
      if (!place()) setOpen(false)
    }
    document.addEventListener('keydown', close)
    document.addEventListener('mousedown', close)
    window.addEventListener('resize', follow)
    window.addEventListener('scroll', follow, true)
    return () => {
      window.removeEventListener('resize', follow)
      window.removeEventListener('scroll', follow, true)
      offs.forEach((off) => off())
      if (timer) clearTimeout(timer)
      document.removeEventListener('keydown', close)
      document.removeEventListener('mousedown', close)
    }
  }, [open, load, place])

  const current = stats?.sessions.find((s) => s.id === sessionId) ?? null
  const hit = current ? rate(current.cacheRead, current.input) : null
  const level = cacheLevel(hit, current?.turns ?? 0)

  return (
    <div ref={root} className="relative" data-testid="cache-status">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('cache.tip')}
        className="inline-flex items-center gap-1.5 px-1.5 rounded hover:bg-ink/[0.06] aria-expanded:bg-ink/[0.06]"
        ref={trigger}
        onClick={() => {
          place()
          setOpen((o) => !o)
        }}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${DOT[level]}`} data-level={level} />
        <span>{t('cache.label')}</span>
        <span className="font-mono-num text-xs text-fg-2" data-testid="cache-value">
          {pct(current && current.turns > 0 ? hit : null)}
        </span>
      </button>
      {open && (
        <div role="dialog" aria-label={t('cache.title')} style={pos} className="fixed max-h-[70vh] overflow-y-auto z-50 p-3 rounded-[10px] border border-line bg-elevated shadow-[var(--shadow-modal)] text-fg-body text-dense">
          <h3 className="m-0 mb-1.5 text-xs font-semibold text-fg">{t('cache.title')}</h3>
          <section>
            <Row head a={t('cache.current')} b={t('cache.overall')} c={t('cache.last')} />
            {current && current.turns > 0 ? (
              <>
                <Row
                  a={
                    <>
                      {current.turns} {t('cache.turns')} · <span className="font-mono-num text-xs">{current.cacheRead.toLocaleString()} / {current.input.toLocaleString()}</span>
                    </>
                  }
                  b={pct(hit)}
                  c={pct(current.last)}
                />
                <div className="h-1 rounded-sm bg-inset my-1">
                  <div className="h-full rounded-sm bg-accent-fg" style={{ width: `${Math.round((hit ?? 0) * 100)}%` }} />
                </div>
                {current.unrecorded > 0 && <p className="mt-1.5 text-xs text-fg-3">{t('cache.unrecorded')}</p>}
              </>
            ) : (
              <p className="my-1 text-xs text-fg-3">{t('cache.empty')}</p>
            )}
            <p className="mt-1.5 text-xs text-fg-3">{t('cache.hint')}</p>
          </section>
          {!!stats?.sessions.length && (
            <section className="mt-3 pt-2.5 border-t border-line-subtle">
              <Row head a={t('cache.all')} b={t('cache.turns')} c={t('cache.hit')} />
              {stats.sessions.map((s) => (
                <Row key={s.id} current={s.id === sessionId} a={<span className="truncate">{s.title}</span>} b={String(s.turns)} c={pct(s.turns ? rate(s.cacheRead, s.input) : null)} />
              ))}
            </section>
          )}
          {!!stats?.background.length && (
            <section className="mt-3 pt-2.5 border-t border-line-subtle">
              <Row head a={t('cache.background')} b="#" c={t('cache.hit')} />
              {stats.background.map((b) => (
                <Row key={b.task} a={<span className="font-mono-num text-xs">{b.task}</span>} b={String(b.calls)} c={pct(rate(b.cacheRead, b.input))} />
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function Row({ a, b, c, head, current }: { a: React.ReactNode; b: React.ReactNode; c: React.ReactNode; head?: boolean; current?: boolean }) {
  return (
    <div className={`grid grid-cols-[1fr_auto_auto] gap-2.5 py-0.5 ${head ? 'text-xs text-fg-3' : ''} ${current ? 'bg-[var(--bg-selected)] rounded px-1' : ''}`} data-testid={head ? undefined : 'cache-row'}>
      <span className="min-w-0 truncate">{a}</span>
      <span className="font-mono-num text-xs text-right min-w-[3.6em]">{b}</span>
      <span className="font-mono-num text-xs text-right min-w-[3.6em]">{c}</span>
    </div>
  )
}

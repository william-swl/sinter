import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../store/toasts'
import { useLearning } from '../store/learning'
import { FilterPill } from '../ui/Switch'
import { LEDGER_TAB_ID } from './tab'
import { DOUBTS, TIERS, type Doubt, type JudgementPatchInput, type SourceInfo, type Tier } from '../../shared/sources'

/**
 * R-SRC-02 / R-DESK-12: what Sinter knows about one source, and the user's override of it. It starts as one line (grade,
 * field, doubts) so the text underneath keeps the screen; "Edit judgement" opens the controls.
 */
export function SourcePanel({ file }: { file: string }) {
  const { t } = useTranslation()
  const [info, setInfo] = useState<SourceInfo | null>(null)
  const [domain, setDomain] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (savedTimer.current && clearTimeout(savedTimer.current)), [])
  // Text being typed is not replaced by a refresh that arrives meanwhile (ledger edits elsewhere, a save finishing).
  const dirty = useRef({ domain: false, note: false })
  // Escape on a field cancels the save already waiting for it, which would otherwise write the text that was just thrown away.
  const escaped = useRef({ domain: 0, note: 0 })
  const noteCount = useId()
  // Saves go one after another, each built from the latest state, so two quick clicks can never overwrite each other.
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef<SourceInfo | null>(null)

  const flashSaved = () => {
    setSaved(true)
    if (savedTimer.current) clearTimeout(savedTimer.current)
    savedTimer.current = setTimeout(() => setSaved(false), 1500)
  }
  const apply = useCallback((next: SourceInfo) => {
    latest.current = next
    setInfo(next)
    setFailed(false)
    if (!dirty.current.domain) setDomain(next.resolved.judgement?.domain ?? '')
    if (!dirty.current.note) setNote(next.resolved.note)
  }, [])
  // Answers come back in any order; only the newest request's answer is used, so a slow reply for the last file cannot overwrite this one.
  const request = useRef(0)
  const load = useCallback(() => {
    const mine = ++request.current
    return window.sinter.sources
      .info(file)
      .then((next) => mine === request.current && apply(next))
      .catch(() => {
        if (mine !== request.current) return
        setInfo(null)
        setFailed(true)
      })
  }, [file, apply])
  // Another file is another form: nothing typed, opened or flashed for the last one carries over.
  const [shownFile, setShownFile] = useState(file)
  if (shownFile !== file) {
    setShownFile(file)
    setEditing(false)
    setSaved(false)
    setDomain('')
    setNote('')
    // The last file's facts are not shown for this one while its own are on the way.
    setInfo(null)
    setFailed(false)
  }
  // The file the panel shows now: a save started for another one must not write its answer (or its patch) into this one.
  const fileNow = useRef(file)
  useEffect(() => {
    dirty.current = { domain: false, note: false }
    fileNow.current = file
  }, [file])
  useEffect(() => {
    let live = true
    const reload = () => live && void load()
    reload()
    const off = window.sinter.on('sources:ledgerChanged', reload)
    return () => {
      live = false
      off()
    }
  }, [load])

  if (!info)
    return failed ? (
      <section className="mt-4 p-3 rounded-lg border border-line-subtle flex items-center gap-2 text-meta" role="alert" data-testid="source-panel-error">
        <span className="text-danger">{t('sources.panel.loadFailed')}</span>
        <button type="button" className="l-btn l-btn-sm" onClick={() => void load()}>
          {t('desk.retry')}
        </button>
      </section>
    ) : null
  const r = info.resolved
  // A save that fails says so, and the controls go back to what is really stored.
  const save = (make: JudgementPatchInput | ((current: SourceInfo['resolved']) => JudgementPatchInput | null), clears?: 'domain' | 'note') => {
    const target = file
    const asked = clears ? escaped.current[clears] : 0
    chain.current = chain.current.then(() => {
      if (fileNow.current !== target) return
      if (clears && escaped.current[clears] !== asked) return
      const patch = typeof make === 'function' ? make(latest.current?.resolved ?? r) : make
      // Nothing to write (Enter and the blur after it both ask): skip.
      if (!patch) {
        if (clears) dirty.current[clears] = false
        return
      }
      // The typed text counts as unsaved until the save is in: a refresh that lands meanwhile must not put the old value back.
      return window.sinter.sources.setJudgement(target, patch).then((next) => {
        if (fileNow.current !== target) return
        if (clears) dirty.current[clears] = false
        // Newer than any refresh still on its way, which may have read the file before this save.
        request.current++
        apply(next)
        flashSaved()
      }, () => {
        toast({ tone: 'warn', title: t('sources.panel.saveFailed') })
        if (fileNow.current !== target) return
        // What was typed stays (and stays unsaved) for another try; the refresh only brings back what was not being edited.
        return load()
      })
    })
  }
  const toggleDoubt = (d: Doubt) => save((cur) => ({ doubts: cur.doubts.includes(d) ? cur.doubts.filter((x) => x !== d) : [...cur.doubts, d] }))
  const commitDomain = () => {
    const next = domain.trim()
    save((cur) => (next === (cur.judgement?.domain ?? '') ? null : { domain: next || null }), 'domain')
  }
  const commitNote = () => {
    const next = note
    save((cur) => (next === cur.note ? null : { note: next }), 'note')
  }

  return (
    <section className="mt-4 p-3 rounded-lg border border-line-subtle space-y-2.5" data-testid="source-panel" aria-label={t('sources.panel.title')}>
      <div className="flex flex-wrap items-center gap-2 text-ui">
        <span className="font-medium text-fg">{t('sources.panel.tier')}</span>
        <span className="text-meta text-fg-2" data-testid="source-tier-state">
          {r.tier ? `${t(`sources.tier.${r.tier}`)} · ${t(`sources.by.${r.tier_by}`, { match: r.ledger_match ?? '' })}` : t('sources.panel.needsVerification')}
        </span>
        {r.judgement?.domain && <span className="text-meta text-fg-2">· {r.judgement.domain}</span>}
        {!editing && r.note && (
          <span className="text-meta text-fg-3 truncate max-w-[16rem]" title={r.note} data-testid="source-note-preview">
            ✎ {r.note}
          </span>
        )}
        {r.out_of_domain && <span className="px-1.5 rounded-full border border-review/40 bg-review/10 text-meta text-review">{t('sources.panel.outOfDomain')}</span>}
        {r.doubts.length > 0 && (
          <span className="px-1.5 rounded-full border border-review/40 text-meta text-review" data-testid="source-doubts">
            {t('sources.panel.doubtCount', { count: r.doubts.length })}
          </span>
        )}
        <span className="flex-1" />
        {saved && (
          <span className="text-meta text-mastered" role="status" data-testid="source-saved">
            {t('sources.panel.saved')}
          </span>
        )}
        <button type="button" className="l-btn l-btn-sm" aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
          {t(editing ? 'sources.panel.done' : 'sources.panel.edit')}
        </button>
      </div>
      {info.ledgerProblem && (
        <div className="text-meta text-review" role="alert">
          {t('sources.panel.ledgerProblem')}
        </div>
      )}
      {info.judgementsProblem && (
        <div className="text-meta text-review" role="alert">
          {t('sources.panel.judgementsProblem')}
        </div>
      )}
      {(info.ledgerProblem || r.ledger_match || (r.tier === null && r.tier_by === 'none')) && (
        <button
          type="button"
          className="text-meta text-accent-soft hover:text-fg"
          onClick={() => useLearning.getState().show({ id: LEDGER_TAB_ID, title: t('sources.ledger.title'), data: 'ledger' })}
        >
          {t('sources.panel.manageLedger')}
        </button>
      )}
      {editing && (
        <>
          <label className="flex items-center gap-2 text-meta">
            <span className="text-fg-3">{t('sources.panel.tier')}</span>
            <select className="l-select !mt-0 !w-auto" aria-label={t('sources.panel.tier')} value={r.judgement?.tier ?? ''} onChange={(e) => save({ tier: (e.target.value || null) as Tier | null })}>
              <option value="">{t('sources.panel.auto')}</option>
              {TIERS.map((x) => (
                <option key={x} value={x}>
                  {t(`sources.tier.${x}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-meta">
            <span className="text-fg-3">{t('sources.panel.domain')}</span>
            <input
              className="l-input !mt-0 !w-40"
              value={domain}
              onChange={(e) => ((dirty.current.domain = true), setDomain(e.target.value))}
              onBlur={commitDomain}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitDomain()
                if (e.key === 'Escape') {
                  // Escape puts the saved text back and does not close the dialog or tab around it.
                  dirty.current.domain = false
                  escaped.current.domain++
                  setDomain(r.judgement?.domain ?? '')
                  e.stopPropagation()
                }
              }}
            />
          </label>
          <div className="flex flex-wrap items-center gap-1.5 text-meta" role="group" aria-label={t('sources.panel.flags')}>
            <FilterPill pressed={!!r.judgement?.out_of_domain} onClick={() => save({ out_of_domain: !r.judgement?.out_of_domain })}>
              {t('sources.panel.markOutOfDomain')}
            </FilterPill>
            {DOUBTS.map((d) => (
              <FilterPill key={d} pressed={r.doubts.includes(d)} onClick={() => toggleDoubt(d)}>
                {t(`sources.doubt.${d}`)}
              </FilterPill>
            ))}
          </div>
          <input
            className="l-input !mt-0"
            aria-label={t('sources.panel.note')}
            placeholder={t('sources.panel.note')}
            maxLength={500}
            aria-describedby={noteCount}
            value={note}
            onChange={(e) => ((dirty.current.note = true), setNote(e.target.value))}
            onBlur={commitNote}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitNote()
              if (e.key === 'Escape') {
                dirty.current.note = false
                escaped.current.note++
                setNote(r.note)
                e.stopPropagation()
              }
            }}
          />
          <span id={noteCount} className="block text-right text-2xs text-fg-3">
            {note.length}/500
          </span>
        </>
      )}
    </section>
  )
}

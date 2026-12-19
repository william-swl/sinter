import { BookMarked, Bug, FileText, FolderOpen, Globe, History, MessageSquare, MessageSquareWarning, Play, Plus, Search, Settings, StickyNote, Scale, HelpCircle, FilePlus, Wrench, type LucideIcon } from 'lucide-react'
import { formatShortcut, isMod, modLabel } from '../../shared/shortcuts'
import { useOverlayRequest } from '../store/overlay'
import { useSettingsDialog } from '../store/settings'
import { openWeb, usePage } from '../browser/BrowserTab'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BriefDialog } from './BriefDialog'
import { HistoryModal } from './HistoryModal'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { openRawFile } from '../source/open'
import { Modal } from '../ui/Modal'
import { search, type Entry } from './search'
import { pushRecent, readRecent, recentFor } from './recent'
import { useNewConcept } from '../store/newConcept'
import { useNewQuestion } from '../store/newQuestion'
import { parseSourceTabId, sourceTabId, sourceTabTitle } from '../source/tab'
import type { SearchHit } from '../../shared/workspace'
import { searchable } from '../../shared/search-query'
import { useFind } from '../ui/highlight'
import { reportImport } from '../shell/imports'

const commands = ['newConcept', 'newQuestion', 'importSource', 'history', 'pin', 'brief', 'browse', 'compile', 'open', 'settings']
/** R-DESK-27: for the developer, not the learner: listed last, in a group of their own. */
const diagnostics = ['report', 'config']
const ICON: Record<string, LucideIcon> = {
  newConcept: Plus,
  newQuestion: HelpCircle,
  importSource: FilePlus,
  history: History,
  pin: MessageSquareWarning,
  brief: FileText,
  browse: Globe,
  compile: Play,
  open: FolderOpen,
  settings: Settings,
  report: Bug,
  config: Wrench,
  concepts: StickyNote,
  claims: Scale,
  files: BookMarked,
  sessions: MessageSquare
}
const SHORTCUT: Record<string, string> = { history: 'mod+shift+Z', pin: 'mod+shift+F', open: 'mod+O', settings: 'mod+,' }
const tags = ['slow', 'wrong', 'miss', 'topic', 'lag', 'helpful']
function currentAnchor() {
  const { active, sessions } = useLearning.getState()
  const session = active?.data === 'chat' ? sessions[active.id] : null
  return {
    at: new Date().toISOString(),
    trace: useWorkspace.getState().traceId,
    concept: session?.conceptId ?? (active?.data === 'concept' ? active.id : null),
    session: session?.id ?? null,
    url: usePage.getState().url || null
  }
}
export function Actions() {
  const { t, i18n } = useTranslation()
  const [mode, set] = useState('')
  const [copied, setCopied] = useState(false)
  const [value, input] = useState('')
  const [tag, choose] = useState('slow')
  const [pos, highlight] = useState(0)
  const [found, setFound] = useState<{ query: string; hits: SearchHit[]; failed?: boolean }>({ query: '', hits: [] })
  const [attempt, setAttempt] = useState(0)
  const [result, status] = useState('')
  const [anchor, capture] = useState<ReturnType<typeof currentAnchor>>()
  const label = (cmd: string) => t(cmd === 'compile' ? 'compiler.compileNow' : 'desk.' + cmd)
  function open(next: string) {
    set(next)
    input('')
    highlight(0)
    status('')
    // Whatever an earlier search found belongs to that search, not to the next time the palette opens.
    setFound({ query: '', hits: [] })
    if (next === 'pin') capture(currentAnchor())
  }
  const close = () => open('')
  // The top bar asks for a dialog through a small store; the request is consumed as it arrives.
  useEffect(
    () =>
      useOverlayRequest.subscribe((s) => {
        if (!s.request) return
        const mode = s.request
        s.clear()
        open(mode)
      }),
    []
  )
  useEffect(() => {
    function key(e: KeyboardEvent) {
      // Escape belongs to the dialog on top (Modal), so a dialog opened from inside this one closes alone.
      if (!isMod(e)) return
      // In a text field ⌘⇧Z is the editor's own redo.
      const t = e.target as HTMLElement | null
      if (e.shiftKey && e.key.toLowerCase() === 'z' && t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return
      const action = ({ k: 'command', F: 'pin', Z: 'history' } as Record<string, string>)[e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()]
      if (action) {
        e.preventDefault()
        open(action)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (mode !== 'report') return
    let live = true
    void window.sinter.report(i18n.language === 'zh').then(
      (data) => {
        if (live) input(data)
      },
      () => live && status(t('desk.fail'))
    )
    return () => {
      live = false
    }
  }, [mode, i18n.language, t])
  function run(cmd: string) {
    close()
    if (cmd === 'compile') void window.sinter.compiler.flush()
    else if (cmd === 'open') void useWorkspace.getState().openFolder()
    else if (cmd === 'newConcept') useNewConcept.getState().show()
    else if (cmd === 'newQuestion') {
      useNewQuestion.getState().setOpen(true)
      window.dispatchEvent(new CustomEvent('sinter:openQueue'))
    } else if (cmd === 'importSource') void window.sinter.ingest.pick().then(reportImport)
    else if (cmd === 'settings') useSettingsDialog.getState().show()
    else if (cmd === 'config') void window.sinter.config()
    else if (cmd === 'browse') openWeb()
    else open(cmd)
  }
  const view = useWorkspace((s) => s.view)!
  const ingest = useLearning((s) => s.ingest)
  // R-DESK-09: ⌘K reaches commands and everything in the project — concepts, claims, files and sessions.
  type Target = { kind: 'command'; id: string } | { kind: 'concept'; id: string; slug: string; title: string } | { kind: 'claim'; id: string; title: string } | { kind: 'raw'; file: string; name: string; indexed: boolean } | { kind: 'session'; id: string } | { kind: 'hit'; hit: SearchHit }
  const entries: Entry<Target>[] = [
    ...commands.map((c) => ({ group: 'commands', label: label(c), value: { kind: 'command', id: c } as Target })),
    ...diagnostics.map((c) => ({ group: 'diagnostics', label: label(c), value: { kind: 'command', id: c } as Target })),
    ...view.concepts.map((c) => ({ group: 'concepts', label: c.title, detail: c.slug, value: { kind: 'concept', id: c.id, slug: c.slug, title: c.title } as Target })),
    ...view.claims.map((c) => ({ group: 'claims', label: c.title, value: { kind: 'claim', id: c.id, title: c.title } as Target })),
    ...view.raw.map((f) => ({ group: 'files', label: f.name, detail: f.file, value: { kind: 'raw', file: f.file, name: f.name, indexed: f.indexed } as Target })),
    ...view.sessions.map((x) => ({ group: 'sessions', label: x.title, value: { kind: 'session', id: x.id } as Target }))
  ]
  const GROUPS = ['commands', 'concepts', 'claims', 'files', 'sessions', 'diagnostics']
  // R-DESK-14: nothing typed yet — what was opened last (only what still exists), then the commands. Typing searches everything.
  const recent = readRecent(view.root).flatMap((r): Entry<Target>[] => {
    const found = entries.find((e) => e.group !== 'commands' && (r.kind === 'raw' ? e.value.kind === 'raw' && e.value.file === r.id : e.value.kind === (r.kind === 'session' ? 'session' : r.kind) && 'id' in e.value && e.value.id === r.id))
    return found ? [{ ...found, group: 'recent' }] : []
  })
  const titles = value.trim() ? search(value, entries, GROUPS) : [...recent, ...entries.filter((e) => e.group === 'commands'), ...entries.filter((e) => e.group === 'diagnostics')]
  // R-DESK-17: below the title matches, where the words are found in the text itself (150 ms after the last key).
  const query = value.trim()
  useEffect(() => {
    if (mode !== 'command' || !searchable(query)) return
    let live = true
    const timer = setTimeout(() => {
      void window.sinter.workspace.search(query).then(
        (hits) => live && setFound({ query, hits }),
        () => live && setFound({ query, hits: [], failed: true })
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [mode, query, attempt])
  // R-DESK-17: while the next answer is on its way the last one stays (faded) instead of the list blinking empty.
  const searching = mode === 'command' && searchable(query) && found.query !== query
  const body: Entry<Target>[] = mode === 'command' && searchable(query) ? found.hits.map((hit) => ({ group: 'body', label: hit.title, value: { kind: 'hit', hit } as Target })) : []
  const list = [...titles, ...body]
  // R-DESK-14: the highlighted row stays in view as the arrow keys move it down a long list.
  useEffect(() => {
    document.querySelector('[data-testid="palette"] [aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [pos, mode])
  // Opening something in a tab, from anywhere, counts as opening it recently.
  const root = view.root
  useEffect(
    () =>
      useLearning.subscribe((s, prev) => {
        if (s.active === prev.active || !s.active) return
        const ref = recentFor(s.active, parseSourceTabId(s.active.id)?.source ?? null)
        if (ref) pushRecent(root, ref)
      }),
    [root]
  )
  function go(target: Target) {
    if (target.kind === 'hit' && found.query !== query) return
    close()
    if (target.kind === 'command') return run(target.id)
    const learning = useLearning.getState()
    if (target.kind === 'hit') {
      const h = target.hit
      useFind.getState().set(value.trim(), h.kind === 'raw' ? sourceTabId(h.source, h.chunkId) : h.id)
      if (h.kind === 'concept') learning.show({ id: h.id, title: h.title, data: 'concept' })
      else if (h.kind === 'claim') learning.show({ id: h.id, title: h.title, data: 'claim' })
      else if (h.kind === 'session') void learning.openSession(h.id)
      else if (h.chunkId) learning.show({ id: sourceTabId(h.source, h.chunkId), title: sourceTabTitle(h.source, h.page), data: 'source' })
      return
    }
    if (target.kind === 'concept') learning.show({ id: target.id, title: target.title, data: 'concept' })
    else if (target.kind === 'claim') learning.show({ id: target.id, title: target.title, data: 'claim' })
    else if (target.kind === 'session') void learning.openSession(target.id)
    else void openRawFile(target.file, target.name, { indexed: target.indexed, busy: ingest.some((i) => i.file === target.file), t })
  }
  const [submitting, setSubmitting] = useState(false)
  async function submit() {
    if (submitting || !value.trim()) return
    setSubmitting(true)
    try {
      await window.sinter.feedback(view.root, { ...anchor, tag, text: value })
      toast({ tone: 'success', title: t('desk.feedbackSaved') })
      close()
    } catch {
      status(t('desk.fail'))
    } finally {
      setSubmitting(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="l-btn h-6 gap-2 px-2.5 min-w-[150px] sm:min-w-[220px] justify-between text-meta text-fg-3 font-normal"
        aria-label={label('command')}
        title={`${t('desk.searchTip')} (${modLabel('K')} · ${t('desk.pin')} ${formatShortcut('mod+shift+F')})`}
        onClick={() => open('command')}
      >
        <span className="flex items-center gap-1.5 truncate">
          <Search className="w-3 h-3 shrink-0" />
          <span className="truncate">{t('desk.searchBox')}</span>
        </span>
        <span className="font-mono-num text-xs shrink-0">{modLabel('K')}</span>
      </button>
      {mode && (
        <Modal title={label(mode)} label={label(mode)} onClose={close} width={mode === 'brief' || mode === 'history' ? 'w-[940px] max-w-[94vw]' : 'w-[560px]'}>
          <div className="space-y-3">
            {mode === 'history' && <HistoryModal close={close} />}
            {mode === 'brief' && <BriefDialog />}
            {mode === 'command' && (
              <>
                <input
                  autoFocus
                  role="combobox"
                  aria-expanded
                  aria-controls="palette-list"
                  aria-autocomplete="list"
                  aria-activedescendant={list.length ? `palette-opt-${Math.min(pos, list.length - 1)}` : undefined}
                  className="l-input !mt-0"
                  placeholder={t('desk.searchPlaceholder')}
                  value={value}
                  onChange={(e) => {
                    input(e.target.value)
                    highlight(0)
                  }}
                  onKeyDown={(e) => {
                    if (!list.length || e.nativeEvent.isComposing) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const chosen = list[Math.min(pos, list.length - 1)]!
                      // A text match left over from the previous words is not what was typed now.
                      go(chosen.value)
                    }
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      highlight((Math.min(pos, list.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
                    }
                  }}
                />
                <div id="palette-list" role="listbox" className={`mt-2 max-h-[50vh] overflow-auto ${searching ? 'opacity-70' : ''}`} aria-busy={searching} data-testid="palette">
                  {list.map((e, i) => (
                    <div key={`${e.group}:${i}`}>
                      {(i === 0 || list[i - 1]!.group !== e.group) && <div className="px-2 pt-2 pb-0.5 text-xs text-fg-3">{t(`desk.group.${e.group}`)}</div>}
                      <button
                        role="option"
                        id={`palette-opt-${i}`}
                        tabIndex={-1}
                        aria-selected={Math.min(pos, list.length - 1) === i}
                        disabled={e.value.kind === 'hit' && found.query !== query}
                        onClick={() => go(e.value)}
                        onMouseMove={() => Math.min(pos, list.length - 1) !== i && highlight(i)}
                        className="w-full text-left rounded px-2 py-1.5 aria-selected:bg-[var(--bg-selected)] flex items-center gap-2"
                      >
                        {(() => {
                          const Icon = e.value.kind === 'command' ? ICON[e.value.id] : e.value.kind === 'hit' ? FileText : ICON[e.group === 'recent' ? ({ concept: 'concepts', claim: 'claims', raw: 'files', session: 'sessions' } as Record<string, string>)[e.value.kind] ?? '' : e.group]
                          return Icon ? <Icon className="w-3.5 h-3.5 shrink-0 text-fg-3" aria-hidden /> : <span className="w-3.5 shrink-0" />
                        })()}
                        <span className="truncate">{e.label}</span>
                        {e.value.kind === 'hit' ? (
                          <span className="truncate text-xs text-fg-3" data-testid="body-hit">
                            {e.value.hit.before}
                            <mark className="bg-transparent text-fg font-medium">{e.value.hit.match}</mark>
                            {e.value.hit.after}
                          </span>
                        ) : (
                          e.detail && e.detail !== e.label && <span className="truncate font-mono-num text-xs text-fg-3">{e.detail}</span>
                        )}
                        {e.value.kind === 'command' && SHORTCUT[e.value.id] && <span className="ml-auto shrink-0 font-mono-num text-xs text-fg-3">{formatShortcut(SHORTCUT[e.value.id]!)}</span>}
                      </button>
                    </div>
                  ))}
                  {mode === 'command' && found.failed && found.query === query && (
                    <p className="px-2 py-3 text-fg-3" role="alert">
                      {t('desk.searchFailed')}{' '}
                      <button type="button" className="l-btn l-btn-subtle h-6 px-2" onClick={() => (setFound({ query: '', hits: [] }), setAttempt((n) => n + 1))}>
                        {t('desk.retry')}
                      </button>
                    </p>
                  )}
                  {value.trim() && list.length === 0 && !found.failed && <p className="px-2 py-3 text-fg-3" role="status">{searching ? t('desk.searching') : t('desk.noResults')}</p>}
                </div>
              </>
            )}
            {mode === 'pin' && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (value.trim()) void submit()
                }}
              >
                <input
                  autoFocus
                  required
                  maxLength={2000}
                  className="l-input !mt-0"
                  value={value}
                  placeholder={t('desk.what')}
                  onChange={(e) => input(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  {tags.map((k) => (
                    <button type="button" className="l-btn px-2 aria-pressed:bg-accent/20" key={k} aria-pressed={tag === k} onClick={() => choose(k)}>
                      {label(k)}
                    </button>
                  ))}
                </div>
                <button disabled={submitting || !value.trim()} className="l-btn l-btn-primary px-3">{t('desk.save')} ↵</button>
              </form>
            )}
            {mode === 'report' && (
              <>
                <pre className="select-text whitespace-pre-wrap break-all max-h-[45vh] overflow-auto text-meta">{value}</pre>
                <div className="flex gap-2">
                <button
                  className="l-btn px-2"
                  disabled={!value}
                  onClick={() => {
                    void navigator.clipboard.writeText(value).then(
                      () => {
                        setCopied(true)
                        setTimeout(() => setCopied(false), 1500)
                      },
                      () => toast({ tone: 'warn', title: t('chat.copyFailed') })
                    )
                  }}
                >
                  {copied ? t('chat.copied') : t('desk.copy')}
                </button>
                <button
                  className="l-btn px-2"
                  disabled={!value}
                  onClick={async () => {
                    try {
                      status((await window.sinter.saveReport()) ?? t('desk.cancelled'))
                    } catch {
                      status(t('desk.fail'))
                    }
                  }}
                >
                  {t('desk.export')}
                </button>
                </div>
              </>
            )}
            {result && (
              <p role="status" className="select-text break-all">
                {result}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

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

const commands = ['history', 'pin', 'report', 'brief', 'browse', 'compile', 'open', 'settings', 'config']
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
  const [value, input] = useState('')
  const [tag, choose] = useState('slow')
  const [pos, highlight] = useState(0)
  const [result, status] = useState('')
  const [anchor, capture] = useState<ReturnType<typeof currentAnchor>>()
  const label = (cmd: string) => t(cmd === 'compile' ? 'compiler.compileNow' : 'desk.' + cmd)
  function open(next: string) {
    set(next)
    input('')
    highlight(0)
    status('')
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
      if (e.key === 'Escape') return set('')
      if (!e.metaKey) return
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
      () => status(t('desk.fail'))
    )
    return () => {
      live = false
    }
  }, [mode, i18n.language, t])
  function run(cmd: string) {
    close()
    if (cmd === 'compile') void window.sinter.compiler.flush()
    else if (cmd === 'open') void useWorkspace.getState().openFolder()
    else if (cmd === 'settings') useSettingsDialog.getState().show()
    else if (cmd === 'config') void window.sinter.config()
    else if (cmd === 'browse') openWeb()
    else open(cmd)
  }
  const list = commands.filter((c) => label(c).toLowerCase().includes(value.toLowerCase()))
  const view = useWorkspace((s) => s.view)!
  async function submit() {
    try {
      await window.sinter.feedback(view.root, { ...anchor, tag, text: value })
      toast({ tone: 'success', title: t('desk.feedbackSaved') })
      close()
    } catch {
      status(t('desk.fail'))
    }
  }
  return (
    <>
      <button className="l-btn text-meta px-2" aria-label={label('command')} onClick={() => open('command')}>
        ⌘K
      </button>
      <button className="l-btn hidden lg:flex text-meta px-2" onClick={() => open('pin')}>
        ⌘⇧F
      </button>
      {mode && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-[var(--backdrop)]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close()
          }}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <section
            role="dialog"
            aria-label={label(mode)}
            className="w-[560px] max-w-[92vw] max-h-[82vh] overflow-auto rounded-xl border border-line bg-surface p-5 text-ui space-y-3"
          >
            <div className="flex justify-between">
              <b>{label(mode)}</b>
              <button className="l-btn" aria-label={t('desk.close')} onClick={close}>
                ×
              </button>
            </div>
            {mode === 'history' && <HistoryModal close={close} />}
            {mode === 'brief' && <BriefDialog />}
            {mode === 'command' && (
              <>
                <input
                  autoFocus
                  className="w-full p-2 border border-line rounded"
                  placeholder={label(mode)}
                  value={value}
                  onChange={(e) => {
                    input(e.target.value)
                    highlight(0)
                  }}
                  onKeyDown={(e) => {
                    if (!list.length || e.nativeEvent.isComposing) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      run(list[pos]!)
                    }
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      highlight((pos + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
                    }
                  }}
                />
                {list.map((c, i) => (
                  <button
                    key={c}
                    onClick={() => run(c)}
                    className="w-full text-left rounded p-2 aria-selected:bg-accent/20"
                    aria-selected={pos === i}
                  >
                    {label(c)}
                  </button>
                ))}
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
                  className="w-full p-2 border border-line rounded"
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
                <button className="l-btn px-3 bg-accent text-on-accent">{t('desk.save')} ↵</button>
              </form>
            )}
            {mode === 'report' && (
              <>
                <pre className="select-text whitespace-pre-wrap break-all max-h-[45vh] overflow-auto text-meta">{value}</pre>
                <button className="l-btn px-2" onClick={() => void navigator.clipboard.writeText(value)}>
                  {t('desk.copy')}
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
              </>
            )}
            {result && (
              <p role="status" className="select-text break-all">
                {result}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  )
}

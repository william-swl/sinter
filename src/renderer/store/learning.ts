import { clearCitationExcerptCache } from '../chat/excerpts'
import type { TabNode } from 'react-resizable-panels'
import type { Kind } from '../dock/layout'
import i18n from '../i18n'
import { useClaimDraft } from '../claims/draft'
import { useNewConcept } from './newConcept'
import { useNewQuestion } from './newQuestion'
import { useOverlayRequest } from './overlay'
import { toast, useToasts } from './toasts'
import { problemAction, taskProblemText } from '../workspace/problems'
import { create } from 'zustand'
import type { QueueItem } from '../../shared/schema'
import type { CompilerState, IngestStatus, SessionView } from '../../shared/workspace'

interface Streaming {
  sessionId: string
  messageId: string
  text: string
}

interface LearningState {
  queue: QueueItem[]
  ingest: IngestStatus[]
  compiler: CompilerState
  sessions: Record<string, SessionView>
  streams: Record<string, Streaming | undefined>
  drafts: Record<string, string>
  active: TabNode<Kind> | null
  /** The conversation tab looked at most recently, even while another tab is in front: where "bring into chat" goes. */
  lastChat: string | null
  target: TabNode<Kind> | null
  show(tab: TabNode<Kind>): void
  /** Tabs of something that was just deleted: the tab with this id, or every tab showing this raw file (R-DESK-15). */
  dropped: { id?: string; file?: string } | null
  dropTabs(what: { id?: string; file?: string }): void
  /** A tab whose content moved on (a source stepped to another page) asks to be renamed. */
  retitle: { id: string; title: string } | null
  hydrate(id: string): Promise<void>
  queueFilter: 'active' | 'archived'
  init(): () => void
  /** Forget per-workspace state (workspace switched or closed). */
  reset(): void
  explore(questionId: string): Promise<void>
  openSession(id: string): Promise<void>
  send(id: string, text: string, attachment?: string): Promise<QueueItem | undefined>
  retry(id: string): Promise<void>
  setFilter(filter: 'active' | 'archived'): void
}

let sessionRequest = 0
const api = () => window.sinter

export const useLearning = create<LearningState>((set, get) => ({
  queue: [],
  ingest: [],
  compiler: { state: 'idle' },
  sessions: {},
  streams: {},
  drafts: {},
  active: null,
  lastChat: null,
  target: null,
  show(target) {
    set({ target: { ...target } })
  },
  dropped: null,
  retitle: null,
  dropTabs(what) {
    set({ dropped: what })
  },
  async hydrate(id) {
    const epoch = sessionRequest
    const session = await api()
      .readSession(id)
      .catch(() => null)
    if (epoch === sessionRequest && session && !get().sessions[id]) set((s) => ({ sessions: { ...s.sessions, [id]: session } }))
  },
  queueFilter: 'active',

  init() {
    let active = true
    let paused = false
    const offs = [
      api().on('providers:changed', ({ circuit }) => {
        if (circuit.open && !paused)
          toast({
            tone: 'warn',
            title: i18n.t('ingest.paused'),
            action: { label: i18n.t('ingest.resume'), run: () => void api().providers.resume() }
          })
        paused = circuit.open
      }),
      api().on('notice', (n) => {
        if (n.kind === 'kickoff_done') toast({ tone: 'success', title: i18n.t('ingest.done', { ...n }), detail: n.file })
        else
          toast({
            tone: 'error',
            title: n.file,
            detail: taskProblemText(i18n.t, n.problem),
            action: problemAction(i18n.t, n.problem, () => void api().ingest.file(n.file), 'raw_router')
          })
      }),
      api().on('queue:changed', (queue) => set({ queue })),
      api().on('ingest:changed', (ingest) => {
        // Excerpts only go stale when a file's ingest finishes or goes away, not with every progress step.
        if (get().ingest.some((old) => !ingest.some((n) => n.file === old.file))) clearCitationExcerptCache()
        set({ ingest })
      }),
      api().on('compiler:changed', (compiler) => {
        set({ compiler })
        if (compiler.state === 'error')
          toast({
            tone: 'error',
            title: i18n.t('compiler.failed'),
            detail: taskProblemText(i18n.t, compiler.problem),
            action: problemAction(i18n.t, compiler.problem, () => void api().compiler.flush(), 'wiki_compiler')
          })
      }),
      api().on('session:changed', (view) => {
        // R-DESK-02: a session nobody has opened yet still keeps what main reports (a background summary, a reply finishing in an unfocused tab).
        set((s) => ({ sessions: { ...s.sessions, [view.id]: view }, streams: view.busy ? s.streams : { ...s.streams, [view.id]: undefined } }))
      }),
      api().on('chat:delta', ({ sessionId, messageId, delta }) => {
        // A session that is loaded and not writing ignores late deltas; one not loaded yet keeps them until it is opened.
        const known = get().sessions[sessionId]
        if (known && !known.busy) return
        const prev = get().streams[sessionId]
        const text = prev?.messageId === messageId ? prev.text + delta : delta
        set((s) => ({ streams: { ...s.streams, [sessionId]: { sessionId, messageId, text } } }))
      })
    ]
    const initial = get()
    void Promise.all([api().queue.list(), api().ingest.status(), api().compiler.state()]).then(([queue, ingest, compiler]) => {
      if (active)
        set((s) => ({
          queue: s.queue === initial.queue ? queue : s.queue,
          ingest: s.ingest === initial.ingest ? ingest : s.ingest,
          compiler: s.compiler === initial.compiler ? compiler : s.compiler
        }))
    }, () => {
      // The panels stay as they are (empty); a first read that failed is said, not left as a silent blank.
      if (active) toast({ tone: 'warn', title: i18n.t('left.initFailed') })
    })
    return () => {
      active = false
      offs.forEach((off) => off())
    }
  },

  reset() {
    clearCitationExcerptCache()
    sessionRequest++
    useClaimDraft.getState().close()
    useNewConcept.getState().close()
    useNewQuestion.getState().setOpen(false)
    useOverlayRequest.getState().clear()
    useToasts.setState(s => ({ toasts: s.toasts.filter(t => t.scope === 'global') }))
    set({
      queue: [],
      queueFilter: 'active',
      lastChat: null,
      ingest: [],
      compiler: { state: 'idle' },
      sessions: {},
      streams: {},
      drafts: {},
      active: null,
      retitle: null,
      dropped: null,
      target: null
    })
  },

  async explore(questionId) {
    const epoch = sessionRequest
    const session = await api().queue.explore(questionId)
    if (epoch === sessionRequest)
      set((s) => ({ sessions: { ...s.sessions, [session.id]: session }, target: { id: session.id, title: session.title, data: 'chat' } }))
  },
  async openSession(id) {
    const epoch = sessionRequest
    const session = await api().session.open(id)
    if (epoch === sessionRequest) set((s) => ({ sessions: { ...s.sessions, [id]: session }, target: { id, title: session.title, data: 'chat' } }))
  },
  async send(id, text, attachment) {
    return (await (attachment ? api().session.send(id, text, attachment) : api().session.send(id, text))).queued
  },
  async retry(id) {
    await api().session.retry(id)
  },

  setFilter(queueFilter) {
    set({ queueFilter })
  }
}))

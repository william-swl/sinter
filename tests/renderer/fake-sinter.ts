import { vi } from 'vitest'
import type { IpcEventName, IpcEventPayloads, SinterApi } from '../../src/shared/ipc'
import type { ProviderStatus, RecentWorkspace, WorkspaceView } from '../../src/shared/workspace'

export interface FakeSinter extends SinterApi {
  /** Push a main-process event to subscribed listeners. */
  emit<E extends IpcEventName>(event: E, payload: IpcEventPayloads[E]): void
  state: { view: WorkspaceView | null; recent: RecentWorkspace[]; providers: ProviderStatus }
}

export const EMPTY_PROVIDERS: ProviderStatus = { providers: [], circuit: { open: false }, configErrors: [], models: {} }

/** In-memory stand-in for the preload bridge. */
export function createFakeSinter(): FakeSinter {
  const listeners = new Map<string, Set<(p: unknown) => void>>()
  const state: FakeSinter['state'] = { view: null, recent: [], providers: EMPTY_PROVIDERS }
  return {
    state,
    dirty: vi.fn(),
    canCloseTab: vi.fn(),
    exitDecision: vi.fn(),
    getAppInfo: vi.fn().mockResolvedValue({ version: '0.0.1', platform: 'darwin' }),
    setTheme: vi.fn().mockResolvedValue(undefined),
    layout: vi.fn(async () => undefined),
    readSession: vi.fn(),
    settings: { get: vi.fn(async () => ({ secure: true, providers: [{ id: 'claude_cli' }], routing: { chat_primary: { provider: 'claude_cli', model: 'm' } }, overrides: null, tasks: [], errors: [] }) as never), saveProvider: vi.fn(async () => {}), removeProvider: vi.fn(async () => {}), setRoute: vi.fn(async () => {}), test: vi.fn(), refreshModels: vi.fn(async () => ({ ok: true, models: [], fetchedAt: '' })), detectClis: vi.fn(async () => []), useShared: vi.fn(async () => {}) },
    cacheStats: vi.fn(async () => ({ sessions: [], background: [], summary: { input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 } })),
    desktopState: vi.fn(async () => false),
    focusSession: vi.fn(),
    note: vi.fn(),
    change: vi.fn(),
    preview: vi.fn(),
    logs: vi.fn(async () => []),
    feedback: vi.fn(),
    report: vi.fn(),
    saveReport: vi.fn(),
    config: vi.fn(),
    browser: vi.fn(async () => ''),
    workspace: {
      current: vi.fn(async () => state.view),
      startupFailure: vi.fn(async () => null),
      recent: vi.fn(async () => state.recent),
      openDialog: vi.fn(async () => ({ status: 'canceled' as const })),
      createDialog: vi.fn(async () => ({ status: 'canceled' as const })),
      openRecent: vi.fn(async () => ({ status: 'canceled' as const })),
      search: vi.fn(async () => []),
      removeRecent: vi.fn(async (root: string) => {
        state.recent = state.recent.filter((r) => r.root !== root)
      })
    },
    providers: { status: vi.fn(async () => state.providers), resume: vi.fn(async () => undefined), recheck: vi.fn(async () => undefined) },
    ingest: { pick: vi.fn(async () => ({ added: [] as string[], failed: [] as { path: string; reason: string }[] })), importFiles: vi.fn(async () => ({ added: [] as string[], failed: [] as { path: string; reason: string }[] })), file: vi.fn(async () => {}), reingest: vi.fn(async () => {}), cancel: vi.fn(async () => {}), delete: vi.fn(async () => {}), status: vi.fn(async () => []) },
    source: { read: vi.fn(), outline: vi.fn(async () => null), citations: vi.fn(async () => []) },
    brief: { preview: vi.fn(), export: vi.fn() },
    audit: { status: vi.fn(async () => ({ audit: null, current: false, configured: false })), run: vi.fn(async () => 'unavailable' as const) },
    claims: { read: vi.fn(), draft: vi.fn(), create: vi.fn(), delete: vi.fn(async () => 'ok' as const), update: vi.fn(), setStatus: vi.fn(), runRigor: vi.fn(), handleChallenge: vi.fn(), markVerified: vi.fn(), impacts: vi.fn(async () => []), acknowledgeImpact: vi.fn() },
    sources: {
      ledger: vi.fn(async () => ({ entries: [], problem: null, path: '~/.workbench/sources.yaml' })),
      saveLedger: vi.fn(async () => {}),
      info: vi.fn(async () => {
        throw new Error('This file has not been indexed yet')
      }),
      setJudgement: vi.fn(),
      links: vi.fn(async () => []),
      fetchLinks: vi.fn(async () => []),
      linkResults: vi.fn(async () => []),
      cancelLinks: vi.fn(async () => {})
    },
    queue: { list: vi.fn(async () => []), setFlags: vi.fn(), confirm: vi.fn(), reject: vi.fn(), explore: vi.fn(), add: vi.fn(), setConcept: vi.fn(), reword: vi.fn(), delete: vi.fn(async () => {}) },
    session: { open: vi.fn(), send: vi.fn(), retry: vi.fn(), rewind: vi.fn(async () => {}), cancel: vi.fn(), rename: vi.fn(async () => {}), setSources: vi.fn(), delete: vi.fn(async () => {}), queueBubble: vi.fn(), queueSelection: vi.fn() },
    compiler: { state: vi.fn(async () => ({ state: 'idle' as const })), flush: vi.fn(), skip: vi.fn(async () => 0) },
    framework: { refresh: vi.fn(async () => 'done' as const) },
    history: { list: vi.fn(async () => []), restore: vi.fn(async () => undefined) },
    logUiAction: vi.fn(async () => undefined),
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener as (p: unknown) => void)
      listeners.set(event, set)
      return () => set.delete(listener as (p: unknown) => void)
    },
    emit: (event, payload) => listeners.get(event)?.forEach((l) => l(payload))
  }
}

export const fake = () => window.sinter as FakeSinter

export function sampleView(over: Partial<WorkspaceView> = {}): WorkspaceView {
  return {
    root: '/Users/me/Sinter/bispecific-antibodies',
    name: 'bispecific-antibodies',
    displayPath: '~/Sinter/bispecific-antibodies',
    concepts: [
      { id: 'c_01', title: 'Core architecture', status: 'mastered', slug: 'core', file: 'concepts/core.md', depth: 0 },
      { id: 'c_02', parent_id: 'c_01', title: 'Chain pairing', status: 'exploring', slug: 'kih', file: 'concepts/kih.md', depth: 1 }
    ],
    invalid: [
      {
        file: 'concepts/kih-notes.md',
        reason: 'Frontmatter line 4: status must be one of …',
        problem: { kind: 'field_enum', key: 'status', line: 4, allowed: ['blind_spot', 'exploring', 'mastered', 'needs_review'], got: 'learning' }
      }
    ],
    raw: [{ file: 'raw/paper_2025.pdf', name: 'paper_2025.pdf', kind: 'pdf', indexed: true }],
    claims: [],
    sessions: [{ file: 'sessions/sess_1.md', id: 'sess_1', title: 'Explore: chain pairing' }],
    masteredCount: 1,
    ...over
  }
}

/** The staged flow starts folded (R-PROV-28); tests that work on its nodes open it first. */
export async function openFlow(user: { click: (el: Element) => Promise<void> }): Promise<void> {
  const { screen } = await import('@testing-library/react')
  const toggle = await screen.findByRole('button', { name: /Advanced: staged flow/ })
  if (toggle.getAttribute('aria-expanded') === 'false') await user.click(toggle)
}

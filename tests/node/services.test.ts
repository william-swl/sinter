// @vitest-environment node
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderStatus, WorkspaceView } from '../../src/shared/workspace'
import { AppServices } from '../../src/main/services'
import { eventually, tempDir } from './helpers'

describe('AppServices', () => {
  let ws: string, data: string
  const cleanups: (() => Promise<void>)[] = []
  let services: AppServices
  let statuses: ProviderStatus[]
  let views: (WorkspaceView | null)[]
  let picked: string | null
  const showError = vi.fn()

  beforeEach(async () => {
    const [a, b] = await Promise.all([tempDir(), tempDir()])
    ;[ws, data] = [a.dir, b.dir]
    cleanups.push(a.cleanup, b.cleanup)
    statuses = []
    views = []
    picked = ws
    showError.mockReset()
    services = new AppServices({
      userDataDir: data,
      providersPath: join(data, 'providers.yaml'),
      pickFolder: async () => picked,
      showError,
      emitWorkspace: (v) => views.push(v),
      emitProviders: (s) => statuses.push(s),
      emitTrace: () => {},
      emit: () => {},
      env: async () => ({ PATH: '/nonexistent' })
    })
  })
  afterEach(async () => {
    await services.close()
    await Promise.all(cleanups.splice(0).map((c) => c()))
  })

  it('creates a workspace, then publishes pending and checked provider health', async () => {
    const result = await services.openDialog('create')
    expect(result).toMatchObject({ status: 'opened', view: { root: ws, concepts: [] } })
    expect(statuses[0]!.providers.every((p) => p.ok === null)).toBe(true)
    expect(statuses[0]!.models).toMatchObject({ claude_cli: 'claude-opus-4-6', direct_api: 'claude-sonnet-4-6' })
    await eventually(() => expect(services.providerStatus().providers.every((p) => p.ok !== null)).toBe(true), 15000)
    const cli = services.providerStatus().providers.find((p) => p.id === 'claude_cli')!
    expect(cli).toMatchObject({ ok: false, problem: { kind: 'command_not_found', command: 'claude' } })
    const key = services.providerStatus().providers.find((p) => p.id === 'direct_api')!
    expect(key).toMatchObject({ ok: false, problem: { kind: 'key_missing', env: 'ANTHROPIC_API_KEY' } })
  }, 20000)

  it('[R-BRIEF-02] exports exactly the previewed brief to the chosen file, and refuses when the project changed in between', async () => {
    const saved: string[] = []
    let cancel = false
    services = new AppServices({
      userDataDir: data,
      providersPath: join(data, 'providers.yaml'),
      pickFolder: async () => picked,
      showError,
      emitWorkspace: () => {},
      emitProviders: () => {},
      emitTrace: () => {},
      emit: () => {},
      env: async () => ({ PATH: '/nonexistent' }),
      saveBrief: async (body) => (cancel ? null : (saved.push(body), '/tmp/brief.md'))
    })
    await services.openDialog('create')
    const made = await services.claims().create({ title: 'Knobs', claim: 'Knobs drive pairing.' })
    if (made === 'invalid') throw new Error('claim')
    const request = { concepts: [], claims: [made.id], zh: false }
    const preview = await services.brief().preview(request)
    expect(await services.brief().export(request, preview.hash)).toEqual({ status: 'saved', path: '/tmp/brief.md' })
    expect(saved).toEqual([preview.markdown])
    cancel = true
    expect(await services.brief().export(request, preview.hash)).toEqual({ status: 'cancelled' })
    cancel = false
    const doc = await services.claims().read(made.id)
    await services.claims().setStatus({ id: made.id, hash: doc.hash, status: 'contested' })
    expect(await services.brief().export(request, preview.hash)).toEqual({ status: 'changed' })
    expect(saved).toHaveLength(1)
  })

  it('attaches a learning engine per open workspace and detaches it on close', async () => {
    expect(() => services.learning()).toThrow('No workspace is open')
    expect(services.queueItems()).toEqual([])
    await services.openDialog('create')
    const engine = services.learning()
    await engine.queue.add({ question: 'Q?', source: 'slash' })
    expect(services.queueItems().map((q) => q.question)).toEqual(['Q?'])
    expect(services.compilerState()).toEqual({ state: 'idle' })
    await services.close()
    expect(() => services.learning()).toThrow('No workspace is open')
  })

  it('reports a cancel without error and shows a native dialog on failure', async () => {
    picked = null
    expect(await services.openDialog('open')).toEqual({ status: 'canceled' })
    picked = ws
    await writeFile(join(ws, 'notes.md'), 'x')
    expect(await services.openDialog('create')).toMatchObject({ status: 'error' })
    expect(showError).toHaveBeenCalledWith('Cannot create workspace', expect.stringMatching(/not empty/))
  })

  it('only reopens folders from the recent list and exposes history and restore', async () => {
    expect(await services.openRecent(ws)).toMatchObject({ status: 'error', message: 'Not in the recent list' })
    await services.openDialog('create')
    const current = services.manager.current!
    const entry = await current.writer.commit([{ path: 'concepts/a.md', content: 'x' }], { actor: 'user', reason: 'add' })
    expect((await services.history()).map((e) => e.snapshot_id)).toEqual([entry!.snapshot_id])
    await services.restore(entry!.snapshot_id)
    expect((await services.history())[0]!.reason).toBe(`rollback to ${entry!.snapshot_id}`)
    expect(await services.openRecent(ws)).toMatchObject({ status: 'opened' })
  })
})

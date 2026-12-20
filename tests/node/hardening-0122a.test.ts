// @vitest-environment node
import { mkdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { resolveCitations } from '../../src/main/ingest/citations'
import { sha256 } from '../../src/main/fs/internal-writes'
import { GlobalProviders } from '../../src/main/providers/global-config'
import { KeyStore } from '../../src/main/providers/keystore'
import { CircuitOpenError, ProviderRouter } from '../../src/main/providers/router'
import { ModelCatalog } from '../../src/main/providers/model-catalog'
import { SettingsService } from '../../src/main/providers/settings'
import { acquireLock, releaseLock } from '../../src/main/workspace/lock'
import { searchWorkspace } from '../../src/main/workspace/search'
import { ConfigSchema } from '../../src/shared/schema'
import { claimText, conceptText, tempDir, writeFiles } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('0.1.22 phase A', () => {
  it('[R-FS-03] a lock on another computer with the same PID is not released by this one', async () => {
    await mkdir(join(dir, '.workbench'), { recursive: true })
    await writeFile(join(dir, '.workbench/lock'), JSON.stringify({ pid: 10, hostname: 'office', started_at: 't' }))
    await releaseLock(dir, { pid: 10, hostname: 'home' })
    expect(JSON.parse(await readFile(join(dir, '.workbench/lock'), 'utf-8')).hostname).toBe('office')
    await acquireLock(dir, { pid: 10, hostname: 'office' }).catch(() => undefined)
    await releaseLock(dir, { pid: 10, hostname: 'office' })
    await expect(stat(join(dir, '.workbench/lock'))).rejects.toThrow()
  })

  it('[R-FS-09] a registered write that never produced an event expires, and a re-marked temporary path moves to the newest end', () => {
    vi.useFakeTimers()
    try {
      const w = new InternalWrites()
      w.register('a.md', 'h1')
      expect(w.has('a.md')).toBe(true)
      vi.advanceTimersByTime(3 * 60_000)
      expect(w.has('a.md')).toBe(false)
      expect(w.consume('a.md', 'h1')).toBe(false)
      w.markTransient('t1')
      vi.advanceTimersByTime(6 * 60_000)
      w.markTransient('t2')
      w.markTransient('t1')
      vi.advanceTimersByTime(5 * 60_000)
      // t2 (marked 5 minutes ago) and t1 (re-marked just before it) are both still within the window.
      expect(w.isTransient('t1')).toBe(true)
      expect(w.isTransient('t2')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('[R-DESK-17] search finds a concept by its title, and re-reads a cached file whose size changed under the same mtime', async () => {
    await writeFiles(dir, {
      'concepts/kih.md': conceptText({ id: 'c_02', title: 'Zebrafish model' }, 'Body without the word.\n'),
      'claims/a.md': claimText({ id: 'cl_01' }, '## Claim\n\nalpha text\n')
    })
    expect((await searchWorkspace(dir, 'zebrafish')).map((h) => h.id)).toEqual(['c_02'])
    expect(await searchWorkspace(dir, 'beta')).toEqual([])
    const path = join(dir, 'claims/a.md')
    const before = await stat(path)
    await writeFile(path, claimText({ id: 'cl_01' }, '## Claim\n\nalpha text beta more\n'))
    await utimes(path, before.atime, before.mtime)
    expect((await searchWorkspace(dir, 'beta')).map((h) => h.id)).toEqual(['cl_01'])
  })

  it('[R-ING-14] a citation through an alias is checked against that alias copy, not against the original', async () => {
    const body = 'The CH3 interface forms a knob into hole.'
    const bytes = 'pdf-bytes'
    const id = sha256(bytes).slice(0, 16)
    const meta = {
      id, source: 'raw/orig.pdf', aliases: ['raw/copy.pdf'], sha256: sha256(bytes), kind: 'pdf', mode: 'text', title: 'P', pages: 1, vision_pages: [], page_routes: [],
      chunks: [{ id: 'p1_chunk1', section_id: 's1', page: 1, start: 0, end: body.length, kind: 'paragraph', fingerprint: sha256(body).slice(0, 16) }],
      parser_version: 2, sections: [{ id: 's1', title: 'I', start: 0, end: body.length, summary: '' }], kickoff_done: true, created_at: 't'
    }
    await writeFiles(dir, { 'raw/copy.pdf': bytes, 'raw/orig.pdf': 'changed original', [`.workbench/raw_cache/${id}/meta.json`]: JSON.stringify(meta), [`.workbench/raw_cache/${id}/text.md`]: body })
    const [viaAlias, viaOriginal] = await resolveCitations(dir, 'A [^raw/copy.pdf#p1_chunk1] B [^raw/orig.pdf#p1_chunk1]')
    expect(viaAlias!.status).toBe('valid')
    expect(viaOriginal!.status).toBe('source_changed')
  })

  it('[R-PROV-02] a background call that waited for a slot does not go out once the budget tripped meanwhile', async () => {
    const config = ConfigSchema.parse({
      providers: { fake: { type: 'cli', command: 'fake' } },
      routing: { queue_resolver: { provider: 'fake', model: 'small' } },
      execution: { max_retries: 0, max_concurrency: 1, circuit_breaker: { consecutive_failures: 3, max_tokens_per_10min: 1000 } }
    })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const calls: number[] = []
    const provider = {
      id: 'fake', type: 'cli' as const, healthCheck: async () => ({ ok: true, detail: '' }),
      invoke: async () => {
        calls.push(calls.length)
        await gate
        return { text: 'ok', usage: { ttftMs: 1, durationMs: 1, inputTokens: 50_000, outputTokens: 50_000, cacheReadTokens: 0, cacheCreationTokens: 0 } }
      }
    }
    const router = new ProviderRouter({ config, providers: new Map([['fake', provider]]), logger: { log: () => ({}) as never, flush: async () => {} }, now: () => 0, sleep: async () => undefined })
    const ask = { systemPrompt: 's', messages: [{ role: 'user' as const, content: 'q' }] }
    const first = router.invoke('queue_resolver', ask)
    const second = router.invoke('queue_resolver', ask)
    const outcome = expect(second).rejects.toBeInstanceOf(CircuitOpenError)
    release()
    await first
    await outcome
    expect(calls).toHaveLength(1)
  })

  it('[R-PROV-18] an unreadable shared providers.yaml does not make a removed project provider take a shared key with it', async () => {
    const globals = new GlobalProviders(join(dir, 'providers.yaml'))
    const keys = new KeyStore(join(dir, 'keys.json'), { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().slice(4) })
    const project = join(dir, 'project')
    await mkdir(join(project, '.workbench'), { recursive: true })
    await writeFile(join(project, '.workbench/config.yaml'), 'providers:\n  mine:\n    type: api_key\n    protocol: anthropic\n')
    await keys.set('mine', 'sk-shared-1234')
    await writeFile(join(dir, 'providers.yaml'), 'providers: [broken')
    const { Writer } = await import('../../src/main/fs/writer')
    const writer = new Writer(project, new InternalWrites())
    const service = new SettingsService({ globals, keys, catalog: new ModelCatalog(join(dir, 'model-catalog.json'), () => {}), env: async () => ({}), project: () => ({ root: project, writer }), changed: async () => undefined })
    await service.removeProvider('mine')
    expect(await keys.get('mine')).toBe('sk-shared-1234')
  })
})

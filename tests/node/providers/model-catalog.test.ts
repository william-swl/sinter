// @vitest-environment node
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ModelCatalog } from '../../../src/main/providers/model-catalog'
import { cacheKeyFor } from '../../../src/main/providers/router'
import { tempDir } from '../helpers'

describe('model catalog', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let logs: string[]
  let catalog: ModelCatalog
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    logs = []
    catalog = new ModelCatalog(join(dir, 'model-catalog.json'), (m) => void logs.push(m))
  })
  afterEach(() => cleanup())

  it('[R-PROV-23] keeps each provider’s model ids sorted and de-duplicated with when they were fetched, and holds nothing else', async () => {
    const entry = await catalog.set('openai', 'http', [{ id: 'b' }, { id: 'a', supportsCache: true }, { id: 'b' }], new Date('2026-12-20T00:00:00Z'))
    expect(entry).toEqual({ fetchedAt: '2026-12-20T00:00:00.000Z', source: 'http', models: [{ id: 'a', supportsCache: true }, { id: 'b' }] })
    await catalog.set('codex', 'cli', [{ id: 'gpt-x' }])
    expect(Object.keys(await catalog.read())).toEqual(['openai', 'codex'])
    await catalog.remove('openai')
    expect(Object.keys(await catalog.read())).toEqual(['codex'])
    const text = await readFile(join(dir, 'model-catalog.json'), 'utf-8')
    expect(text).not.toContain('://')
    expect(text).not.toMatch(/api_key|secret|sk-/)
  })

  it('[R-PROV-23] writes one after another, so quick refreshes of different providers all stay', async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => catalog.set(`p${i}`, 'http', [{ id: `m${i}` }])))
    expect(Object.keys(await catalog.read()).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `p${i}`))
  })

  it('[R-PROV-23] a missing file is empty and silent; a damaged one reads as empty, is reported and is replaced by the next refresh; an unreadable one is left alone', async () => {
    expect(await catalog.read()).toEqual({})
    expect(logs).toEqual([])
    await writeFile(catalog.path, '{ nope')
    expect(await catalog.read()).toEqual({})
    expect(logs[0]).toContain('damaged')
    await catalog.set('p', 'http', [{ id: 'm' }])
    expect(Object.keys(await catalog.read())).toEqual(['p'])
    await chmod(catalog.path, 0o000)
    await expect(catalog.set('q', 'http', [{ id: 'm' }])).rejects.toMatchObject({ code: 'EACCES' })
    await chmod(catalog.path, 0o600)
    expect(Object.keys(await catalog.read())).toEqual(['p'])
  })

  it('[R-PROV-26] the cache key tells a workspace and the foreground chat from the background tasks, and is stable', () => {
    const a = cacheKeyFor('/work/a', 'chat_primary')
    expect(a).toMatch(/^sinter:[0-9a-f]{8}:main$/)
    expect(cacheKeyFor('/work/a', 'raw_router')).toBe(a.replace(':main', ':fast'))
    expect(cacheKeyFor('/work/a', 'wiki_compiler')).toBe(cacheKeyFor('/work/a', 'queue_resolver'))
    expect(cacheKeyFor('/work/b', 'chat_primary')).not.toBe(a)
    expect(cacheKeyFor('/work/a', 'chat_primary')).toBe(a)
  })

  it('[R-PROV-23] a write whose guard fails in the queue is dropped and leaves the file as it was', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const c = new ModelCatalog(join(dir, 'model-catalog.json'), () => {})
      await c.set('p', 'http', [{ id: 'old' }])
      expect(await c.set('p', 'http', [{ id: 'late' }], new Date(), () => false)).toBeNull()
      expect((await c.read()).p!.models.map((m) => m.id)).toEqual(['old'])
    } finally {
      await cleanup()
    }
  })

  it('[R-PROV-23] a model listed twice keeps its first entry, with the hints that came with it', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const c = new ModelCatalog(join(dir, 'model-catalog.json'), () => {})
      const entry = await c.set('p', 'http', [{ id: 'm', supportsVision: true }, { id: 'a' }, { id: 'm', supportsVision: false }])
      expect(entry?.models).toEqual([{ id: 'a' }, { id: 'm', supportsVision: true }])
    } finally {
      await cleanup()
    }
  })
})

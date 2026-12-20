// @vitest-environment node
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cliModels } from '../../../src/main/providers/cli-models'
import { cliDialect } from '../../../src/shared/cli-dialect'
import { tempDir } from '../helpers'

describe('local CLI model catalogs', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let logs: string[]
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    logs = []
  })
  afterEach(() => cleanup())
  const log = (m: string) => void logs.push(m)

  it('[R-PROV-22] Codex lists only visible models, best priority first', async () => {
    await writeFile(
      join(dir, 'models_cache.json'),
      JSON.stringify({
        models: [
          { slug: 'b', visibility: 'list', priority: 2 },
          { slug: 'hidden', visibility: 'hide', priority: 0 },
          { slug: 'a', visibility: 'list', priority: 1 },
          { visibility: 'list', priority: 3 }
        ]
      })
    )
    expect(await cliModels('codex', { CODEX_HOME: dir }, log)).toEqual(['a', 'b'])
    expect(logs).toEqual([])
  })

  it('[R-PROV-22] Claude Code uses the newest -cc catalog and keeps the main section only', async () => {
    const catalog = join(dir, 'cache', 'model-catalog')
    await mkdir(catalog, { recursive: true })
    const cc = (fetchedAt: string, ids: [string, string][]) => JSON.stringify({ fetchedAt, catalog: { config: { models: ids.map(([id, section]) => ({ id, section })) } } })
    await writeFile(join(catalog, 'old-cc.json'), cc('2026-01-01T00:00:00Z', [['claude-old', 'main']]))
    await writeFile(join(catalog, 'new-cc.json'), cc('2026-02-01T00:00:00Z', [['claude-new', 'main'], ['claude-more', 'overflow'], ['claude-gone', 'deprecated']]))
    await writeFile(join(catalog, 'new-cc.badges.json'), cc('2026-03-01T00:00:00Z', [['claude-badge', 'main']]))
    expect(await cliModels('claude', { CLAUDE_CONFIG_DIR: dir }, log)).toEqual(['claude-new'])
  })

  it('[R-PROV-22] without a -cc catalog Claude Code falls back to the published document', async () => {
    const catalog = join(dir, 'cache', 'model-catalog')
    await mkdir(catalog, { recursive: true })
    const doc = { surfaces: { cc: { model_selector_config: [{ models: [{ id: 'claude-x', section: 'main' }, { id: 'claude-y', section: 'overflow' }] }] } } }
    await writeFile(join(catalog, 'published-abc.json'), JSON.stringify({ fetchedAt: '2026-01-01T00:00:00Z', document: doc }))
    await writeFile(join(catalog, 'published-floor.json'), JSON.stringify({ version: 1 }))
    expect(await cliModels('claude', { CLAUDE_CONFIG_DIR: dir }, log)).toEqual(['claude-x'])
  })

  it('[R-PROV-22] a missing catalog is silent, a damaged or unreadable one is reported, and nothing is invented', async () => {
    expect(await cliModels('codex', { CODEX_HOME: dir }, log)).toEqual([])
    expect(await cliModels('claude', { CLAUDE_CONFIG_DIR: dir }, log)).toEqual([])
    expect(logs).toEqual([])
    await writeFile(join(dir, 'models_cache.json'), '{ nope')
    expect(await cliModels('codex', { CODEX_HOME: dir }, log)).toEqual([])
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('damaged')
    await writeFile(join(dir, 'models_cache.json'), '{"models":[]}')
    await chmod(join(dir, 'models_cache.json'), 0o000)
    expect(await cliModels('codex', { CODEX_HOME: dir }, log)).toEqual([])
    expect(logs[1]).toMatch(/EACCES.*retried/)
  })

  it('[R-PROV-22] the dialect follows the command file name for both the provider and the settings page', () => {
    expect(cliDialect('/opt/bin/codex')).toBe('codex')
    expect(cliDialect('C:\\tools\\Codex.cmd')).toBe('codex')
    expect(cliDialect('claude')).toBe('claude')
  })
})

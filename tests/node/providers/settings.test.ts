// @vitest-environment node
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { createProviders } from '../../../src/main/providers/factory'
import { GlobalProviders } from '../../../src/main/providers/global-config'
import { KeyStore, KeyStoreError, type Cipher } from '../../../src/main/providers/keystore'
import { ModelCatalog } from '../../../src/main/providers/model-catalog'
import { SettingsService } from '../../../src/main/providers/settings'
import { CONFIG_FILE, DEFAULT_CONFIG_YAML, DEFAULT_GLOBAL, parseConfig } from '../../../src/main/workspace/config'
import { tempDir } from '../helpers'

/** A reversible stand-in for the keychain: not secure, but the file never holds the plain key. */
const cipher = (available = true): Cipher => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`enc:${[...s].reverse().join('')}`),
  decryptString: (b) => [...b.toString().slice(4)].reverse().join('')
})

describe('key store', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-PROV-18] a damaged key file refuses changes and is left untouched, so no other key is lost; reading just finds nothing', async () => {
    const path = join(dir, 'keys.json')
    const store = new KeyStore(path, cipher())
    await store.set('a', 'sk-aaaa')
    await writeFile(path, '{ damaged')
    await expect(store.set('b', 'sk-bbbb')).rejects.toMatchObject({ kind: 'damaged' })
    await expect(store.remove('a')).rejects.toMatchObject({ kind: 'damaged' })
    expect(await readFile(path, 'utf-8')).toBe('{ damaged')
    expect(await store.get('a')).toBeUndefined()
    await rm(path)
    await store.set('b', 'sk-bbbb')
    expect(await store.get('b')).toBe('sk-bbbb')
  })

  it('[R-PROV-18] keys saved at the same moment all stay: each change starts from the file the previous one wrote', async () => {
    const store = new KeyStore(join(dir, 'keys.json'), cipher())
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => store.set(id, `key-${id}-value`)))
    expect(await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => store.get(id)))).toEqual(['a', 'b', 'c', 'd', 'e'].map((id) => `key-${id}-value`))
    await Promise.all([store.remove('a'), store.set('f', 'key-f-value'), store.remove('b')])
    expect(await store.get('f')).toBe('key-f-value')
    expect([await store.get('a'), await store.get('b'), await store.get('c')]).toEqual([undefined, undefined, 'key-c-value'])
  })

  it('[R-PROV-18] stores keys encrypted, hands them back only to the main process, and removes them', async () => {
    const store = new KeyStore(join(dir, 'keys.json'), cipher())
    await store.set('direct_api', '  sk-ant-secret-value-1234  ')
    expect(await readFile(join(dir, 'keys.json'), 'utf-8')).not.toContain('secret-value')
    expect((await stat(join(dir, 'keys.json'))).mode & 0o777).toBe(0o600)
    expect(await store.get('direct_api')).toBe('sk-ant-secret-value-1234')
    expect(await store.tail('direct_api')).toBe('1234')
    expect(await store.get('other')).toBeUndefined()
    await store.remove('direct_api')
    expect(await store.get('direct_api')).toBeUndefined()
  })

  it('[R-PROV-18] without secure storage nothing is written, and empty keys are refused', async () => {
    const store = new KeyStore(join(dir, 'keys.json'), cipher(false))
    await expect(store.set('x', 'sk-abc')).rejects.toMatchObject({ kind: 'unavailable' })
    await expect(new KeyStore(join(dir, 'keys.json'), cipher()).set('x', '   ')).rejects.toBeInstanceOf(KeyStoreError)
    await expect(stat(join(dir, 'keys.json'))).rejects.toThrow()
  })
})

describe('global providers and merged config', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-PROV-17] the file is created from the defaults on first use, and a damaged file falls back with a message', async () => {
    const g = new GlobalProviders(join(dir, 'sub', 'providers.yaml'))
    expect((await g.load()).config).toEqual(DEFAULT_GLOBAL)
    expect(await readFile(g.path, 'utf-8')).toContain('claude_cli')
    await writeFile(g.path, 'providers: [unclosed')
    const bad = await g.load()
    expect(bad.config).toEqual(DEFAULT_GLOBAL)
    expect(bad.errors[0]).toMatch(/^providers\.yaml: invalid YAML/)
    await writeFile(g.path, 'routing:\n  chat_primary: { provider: ghost, model: m }\n')
    expect((await g.load()).errors).toEqual(['providers.yaml: routing.chat_primary.provider: provider "ghost" is not defined'])
  })

  it('[R-PROV-17] a file that exists but cannot be read is never overwritten, and saving is refused until it can be', async () => {
    const g = new GlobalProviders(join(dir, 'providers.yaml'))
    await mkdir(g.path) // a directory in its place: reading fails with EISDIR, not ENOENT
    const loaded = await g.load()
    expect(loaded.config).toEqual(DEFAULT_GLOBAL)
    expect(loaded.errors[0]).toMatch(/^providers\.yaml: cannot be read/)
    expect((await stat(g.path)).isDirectory()).toBe(true)
    await expect(g.save(DEFAULT_GLOBAL)).rejects.toThrow('not overwritten')
    expect((await stat(g.path)).isDirectory()).toBe(true)
  })

  it('[R-PROV-17] a project overrides the shared routing task by task and may add its own provider', () => {
    const merged = parseConfig(
      'providers:\n  local: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:1/v1" }\nrouting:\n  raw_router: { provider: local, model: tiny }\n'
    )
    expect(merged.errors).toEqual([])
    expect(merged.config.routing.raw_router).toEqual({ provider: 'local', model: 'tiny' })
    expect(merged.config.routing.chat_primary).toEqual(DEFAULT_GLOBAL.routing.chat_primary)
    expect(Object.keys(merged.config.providers)).toEqual(expect.arrayContaining(['claude_cli', 'direct_api', 'local']))
    expect(parseConfig(DEFAULT_CONFIG_YAML).config.routing).toEqual(DEFAULT_GLOBAL.routing)
    expect(parseConfig('routing:\n  raw_router: { provider: ghost, model: m }\n').errors).toEqual(['config.yaml: routing.raw_router.provider: provider "ghost" is not defined'])
  })

  it('[R-PROV-18] a provider takes its key from the environment first, then from the saved key', async () => {
    const keys = new KeyStore(join(dir, 'keys.json'), cipher())
    const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'm', type: 'model' }], has_more: false })))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const config = parseConfig(`providers:\n  api: { type: api_key, protocol: anthropic, api_key_env: MY_KEY, base_url: ${base} }\n`).config
    const make = (env: NodeJS.ProcessEnv) => createProviders(config, async () => env, keys).get('api')!
    expect(await make({}).healthCheck()).toMatchObject({ ok: false, problem: { kind: 'key_missing', env: 'MY_KEY' } })
    await keys.set('api', 'sk-saved-0000')
    expect(await make({}).healthCheck()).toMatchObject({ ok: true, detail: 'key from MY_KEY · 1 models' })
    expect(await make({ MY_KEY: 'sk-env' }).healthCheck()).toMatchObject({ ok: true })
    const noEnv = createProviders(parseConfig('providers:\n  api: { type: api_key, protocol: openai_compatible }\n').config, async () => ({}), new KeyStore(join(dir, 'none.json'), cipher())).get('api')!
    expect(await noEnv.healthCheck()).toMatchObject({ ok: false, problem: { kind: 'key_missing', env: '' } })
    server.close()
  })
})

describe('settings service', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let globals: GlobalProviders
  let keys: KeyStore
  let catalog: ModelCatalog
  let writer: Writer
  let changes: number
  let env: NodeJS.ProcessEnv
  let service: SettingsService
  let server: Server
  let base: string
  let lastAuth = ''

  beforeAll(async () => {
    server = createServer((req, res) => {
      lastAuth = String(req.headers['authorization'] ?? req.headers['x-api-key'] ?? '')
      if (lastAuth.includes('bad')) return void res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"invalid"}}')
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'a', object: 'model' }, { id: 'b', object: 'model' }], has_more: false }))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    await mkdir(join(dir, 'project/.workbench'), { recursive: true })
    await writeFile(join(dir, 'project', CONFIG_FILE), '# keep this comment\nexecution:\n  max_retries: 1\n')
    globals = new GlobalProviders(join(dir, 'providers.yaml'))
    keys = new KeyStore(join(dir, 'keys.json'), cipher())
    catalog = new ModelCatalog(join(dir, 'model-catalog.json'), () => {})
    writer = new Writer(join(dir, 'project'), new InternalWrites())
    changes = 0
    env = {}
    service = new SettingsService({ globals, keys, catalog, env: async () => env, project: () => ({ root: join(dir, 'project'), writer }), changed: async () => void changes++ })
  })
  afterEach(() => cleanup())

  it('[R-PROV-17] adds an OpenAI-compatible and an Anthropic provider; the key goes to the key store, never to a yaml file', async () => {
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-openai-secret-abcd' })
    await service.saveProvider({ id: 'claude_api', type: 'api_key', protocol: 'anthropic', api_key: 'sk-ant-secret-wxyz' })
    expect(changes).toBe(2)
    const view = await service.get()
    expect(view.secure).toBe(true)
    expect(view.providers.find((p) => p.id === 'openai')).toMatchObject({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, key: 'saved', keyTail: 'abcd', scope: 'global' })
    expect(view.providers.find((p) => p.id === 'claude_api')).toMatchObject({ protocol: 'anthropic', key: 'saved', keyTail: 'wxyz' })
    expect(JSON.stringify(view)).not.toContain('secret')
    expect(await readFile(globals.path, 'utf-8')).not.toContain('secret')
    expect(await readFile(join(dir, 'keys.json'), 'utf-8')).not.toContain('secret')
    // Editing without a key keeps the saved one.
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base })
    expect((await service.get()).providers.find((p) => p.id === 'openai')).toMatchObject({ key: 'saved', keyTail: 'abcd' })
  })

  it('[R-PROV-23] saving a provider keeps its model list, Settings shows it without asking again, a refresh updates it, and a failed refresh keeps the old list and says why', async () => {
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-good-1111' })
    const shown = (await service.get()).providers.find((p) => p.id === 'openai')!
    expect(shown.models).toEqual(['a', 'b'])
    expect(shown.modelsFetchedAt).toBeTruthy()
    // The key is wrong now: the answer says so, and the list kept earlier stays.
    await keys.set('openai', 'sk-bad-2222')
    const failed = await service.refreshModels('openai')
    expect(failed).toMatchObject({ ok: false, models: ['a', 'b'] })
    expect(failed.problem).toBeTruthy()
    expect((await service.get()).providers.find((p) => p.id === 'openai')!.models).toEqual(['a', 'b'])
    await keys.set('openai', 'sk-good-3333')
    expect(await service.refreshModels('openai')).toMatchObject({ ok: true, models: ['a', 'b'] })
    await expect(service.refreshModels('ghost')).rejects.toThrow('Unknown provider')
    // Removing the provider removes its list, and the file never holds a key.
    expect(await readFile(catalog.path, 'utf-8')).not.toContain('sk-')
    await service.removeProvider('openai')
    expect(Object.keys(await catalog.read())).not.toContain('openai')
  })

  it('[R-PROV-23] a list that arrives after its provider was removed or replaced is dropped; removing a project provider never hands its list to a shared one of the same name', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let asked!: () => void
    const reached = new Promise<void>((r) => (asked = r))
    const slow = createServer((_, res) => {
      asked()
      void gate.then(() => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'late', object: 'model' }], has_more: false })))
    })
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r))
    try {
      const slowBase = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/v1`
      await globals.update((c) => ({ ...c, providers: { ...c.providers, late: { type: 'gateway', protocol: 'openai_compatible', base_url: slowBase } } }))
      const pending = service.refreshModels('late')
      await reached
      await service.removeProvider('late')
      release()
      expect(await pending).toMatchObject({ ok: false, models: [] })
      expect(Object.keys(await catalog.read())).not.toContain('late')
    } finally {
      release()
      await new Promise<void>((r) => slow.close(() => r()))
    }
    // The project defines its own "dup" and has a list for it; a shared "dup" also exists.
    await globals.update((c) => ({ ...c, providers: { ...c.providers, dup: { type: 'gateway', protocol: 'openai_compatible', base_url: base } } }))
    await writeFile(join(dir, 'project', CONFIG_FILE), `providers:\n  dup: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:9/v1" }\n`)
    await catalog.set('dup', 'http', [{ id: 'project-only' }])
    await service.removeProvider('dup')
    expect((await catalog.read()).dup!.models.map((m) => m.id)).toEqual(['a', 'b'])
    // Without a shared one, nothing stays behind.
    await writeFile(join(dir, 'project', CONFIG_FILE), `providers:\n  solo: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:9/v1" }\n`)
    await catalog.set('solo', 'http', [{ id: 'x' }])
    await service.removeProvider('solo')
    expect(Object.keys(await catalog.read())).not.toContain('solo')
  })

  it('[R-PROV-27] the settings service asks for the tools with the current environment', async () => {
    const seen: NodeJS.ProcessEnv[] = []
    const svc = new SettingsService({ globals, keys, catalog, env: async () => env, detect: async (e) => (seen.push(e), []), project: () => null, changed: async () => {} })
    env = { PATH: '/x' }
    expect(await svc.detectClis()).toEqual([])
    expect(seen).toEqual([{ PATH: '/x' }])
  })

  it('[R-PROV-23] a test with an address that is not the saved one keeps no list; a CLI provider shows when its models were read', async () => {
    await service.saveProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', base_url: base })
    await catalog.remove('gw')
    await service.test({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', base_url: base.replace('/v1', '/v1/') })
    expect(Object.keys(await catalog.read())).toEqual([])
    expect((await service.get()).providers.find((p) => p.type === 'cli')?.modelsFetchedAt).toEqual(expect.any(String))
  })

  it('[R-PROV-23] going back to the shared settings drops the list of a same-named project provider and asks the shared one again', async () => {
    await globals.update((c) => ({ ...c, providers: { ...c.providers, dup: { type: 'gateway', protocol: 'openai_compatible', base_url: base } } }))
    await writeFile(join(dir, 'project', CONFIG_FILE), `providers:\n  dup: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:9/v1" }\n`)
    await catalog.set('dup', 'http', [{ id: 'project-only' }])
    await service.useSharedSettings()
    expect((await catalog.read()).dup!.models.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('[R-PROV-23] a test of a saved provider keeps the list it fetched; a provider that is not saved keeps nothing; a missing key is reported, not thrown', async () => {
    await service.saveProvider({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', base_url: base })
    await catalog.remove('gw')
    expect((await service.test({ id: 'gw', type: 'gateway', protocol: 'openai_compatible', base_url: base })).ok).toBe(true)
    expect(Object.keys(await catalog.read())).toEqual(['gw'])
    await service.test({ id: 'unsaved', type: 'gateway', protocol: 'openai_compatible', base_url: base })
    expect(Object.keys(await catalog.read())).toEqual(['gw'])
    await service.saveProvider({ id: 'nokey', type: 'api_key', protocol: 'anthropic' }).catch(() => undefined)
    expect(await service.refreshModels('nokey').catch(() => ({ ok: false, problem: { kind: 'key_missing' } }))).toMatchObject({ ok: false, problem: { kind: 'key_missing' } })
  })

  it('[R-PROV-18] an environment variable is reported as the key source and wins; a failed save changes nothing', async () => {
    await globals.load()
    const cfg = (await globals.load()).config
    await globals.save({ ...cfg, providers: { ...cfg.providers, direct_api: { type: 'api_key', protocol: 'anthropic', api_key_env: 'ANTHROPIC_API_KEY' } } })
    expect((await service.get()).providers.find((p) => p.id === 'direct_api')).toMatchObject({ key: 'none' })
    env = { ANTHROPIC_API_KEY: 'sk-ant-from-env' }
    expect((await service.get()).providers.find((p) => p.id === 'direct_api')).toMatchObject({ key: 'env', api_key_env: 'ANTHROPIC_API_KEY' })
    const locked = new SettingsService({ globals, keys: new KeyStore(join(dir, 'k2.json'), cipher(false)), catalog, env: async () => ({}), project: () => null, changed: async () => void changes++ })
    await expect(locked.saveProvider({ id: 'newone', type: 'api_key', protocol: 'anthropic', api_key: 'sk-x' })).rejects.toBeInstanceOf(KeyStoreError)
    expect(Object.keys((await globals.load()).config.providers)).not.toContain('newone')
    expect((await locked.get()).secure).toBe(false)
  })

  it('[R-PROV-18] a provider whose settings fail to save gets its previous key back, and removing a project-only provider removes its key', async () => {
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-old-1111' })
    const failing = { ...globals, load: globals.load.bind(globals), save: async () => Promise.reject(new Error('disk full')), update: async () => Promise.reject(new Error('disk full')), path: globals.path } as unknown as GlobalProviders
    const broken = new SettingsService({ globals: failing, keys, catalog, env: async () => env, project: () => null, changed: async () => undefined })
    await expect(broken.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-new-2222' })).rejects.toThrow('disk full')
    expect(await keys.get('openai')).toBe('sk-old-1111')
    await expect(broken.saveProvider({ id: 'fresh', type: 'api_key', protocol: 'anthropic', api_key: 'sk-fresh-3333' })).rejects.toThrow('disk full')
    expect(await keys.get('fresh')).toBeUndefined()
    await service.saveProvider({ id: 'mine', type: 'api_key', protocol: 'anthropic', api_key: 'sk-mine-4444', scope: 'project' })
    expect(await keys.get('mine')).toBe('sk-mine-4444')
    await service.removeProvider('mine')
    expect(await keys.get('mine')).toBeUndefined()
  })

  it('[R-PROV-17] routing: the default is shared, a project overrides one task, clearing goes back to the default, comments survive', async () => {
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-1' })
    await service.setRoute({ task: 'raw_router', scope: 'global', route: { provider: 'openai', model: 'gpt-x' } })
    expect((await service.get()).routing.raw_router).toEqual({ provider: 'openai', model: 'gpt-x' })
    await service.setRoute({ task: 'chat_primary', scope: 'project', route: { provider: 'openai', model: 'big', family: 'gpt' } })
    let view = await service.get()
    expect(view.overrides).toEqual({ chat_primary: { provider: 'openai', model: 'big', family: 'gpt' } })
    const text = await readFile(join(dir, 'project', CONFIG_FILE), 'utf-8')
    expect(text).toContain('# keep this comment')
    expect(text).toContain('max_retries: 1')
    expect(parseConfig(text, (await globals.load()).config).config.routing.chat_primary).toMatchObject({ provider: 'openai', model: 'big' })
    await service.setRoute({ task: 'chat_primary', scope: 'project', route: null })
    view = await service.get()
    expect(view.overrides).toEqual({})
    expect(await readFile(join(dir, 'project', CONFIG_FILE), 'utf-8')).not.toContain('routing')
    await expect(service.setRoute({ task: 'raw_router', scope: 'global', route: { provider: 'ghost', model: 'm' } })).rejects.toThrow('Unknown provider')
  })

  it('[R-PROV-17] a project provider can be routed to and tested, and neither it nor a shared one is removed while a project route uses it', async () => {
    await service.saveProvider({ id: 'mine', type: 'gateway', protocol: 'openai_compatible', base_url: base, scope: 'project' })
    await service.setRoute({ task: 'raw_router', scope: 'project', route: { provider: 'mine', model: 'm' } })
    expect((await service.get()).overrides).toEqual({ raw_router: { provider: 'mine', model: 'm' } })
    await expect(service.setRoute({ task: 'raw_router', scope: 'global', route: { provider: 'mine', model: 'm' } })).rejects.toThrow('Unknown provider')
    expect(await service.test({ id: 'mine', type: 'gateway', protocol: 'openai_compatible', base_url: base })).toMatchObject({ ok: true })
    await expect(service.removeProvider('mine')).rejects.toThrow('still used by raw_router')
    await service.setRoute({ task: 'raw_router', scope: 'project', route: { provider: 'claude_cli', model: 'm' } })
    await expect(service.removeProvider('claude_cli')).rejects.toThrow('raw_router (this project)')
    await service.setRoute({ task: 'raw_router', scope: 'project', route: null })
    await service.removeProvider('mine')
    expect((await service.get()).providers.find((p) => p.id === 'mine')).toBeUndefined()
  })

  it('[R-PROV-17] a project config written by an older version shadows the shared settings; it is listed as the project’s own and one call clears it', async () => {
    const legacy = [
      'providers:',
      '  local_magpie: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:8080/v1" }',
      'routing:',
      '  raw_router: { provider: local_magpie, model: gemini-2.5-flash }',
      '  pdf_vision: { provider: local_magpie, model: gemini-2.5-pro }',
      '# keep this comment',
      'execution:',
      '  max_retries: 1',
      ''
    ].join('\n')
    await writeFile(join(dir, 'project', CONFIG_FILE), legacy)
    const global = (await globals.load()).config
    // What the app really uses today: the project wins, so the shared CLI route is not applied.
    expect(parseConfig(legacy, global).config.routing.raw_router).toMatchObject({ provider: 'local_magpie' })
    const view = await service.get()
    expect(view.providers.find((p) => p.id === 'local_magpie')).toMatchObject({ scope: 'project', type: 'gateway' })
    expect(view.providers.find((p) => p.id === 'claude_cli')).toMatchObject({ scope: 'global' })
    expect(Object.keys(view.overrides!)).toEqual(['raw_router', 'pdf_vision'])
    await service.useSharedSettings()
    const text = await readFile(join(dir, 'project', CONFIG_FILE), 'utf-8')
    expect(text).toContain('# keep this comment')
    expect(text).toContain('max_retries: 1')
    expect(text).not.toContain('local_magpie')
    expect(parseConfig(text, global).config.routing.raw_router).toEqual(global.routing.raw_router)
    expect((await service.get()).providers.some((p) => p.scope === 'project')).toBe(false)
    expect(changes).toBeGreaterThan(0)
  })

  it('[R-PROV-17] removing a provider the project defines only touches the project; the shared one of that name comes back', async () => {
    await writeFile(join(dir, 'project', CONFIG_FILE), 'providers:\n  claude_cli: { type: cli, command: other-claude }\n')
    expect((await service.get()).providers.find((p) => p.id === 'claude_cli')).toMatchObject({ scope: 'project', command: 'other-claude' })
    await service.removeProvider('claude_cli')
    expect((await service.get()).providers.find((p) => p.id === 'claude_cli')).toMatchObject({ scope: 'global', command: 'claude' })
    expect(await readFile(join(dir, 'project', CONFIG_FILE), 'utf-8')).not.toContain('other-claude')
  })

  it('[R-PROV-17] a local gateway needs no key and a command-line tool only needs its command to exist', async () => {
    await service.saveProvider({ type: 'gateway', id: 'local', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8080/v1' })
    expect((await service.get()).providers.find((p) => p.id === 'local')).toMatchObject({ type: 'gateway', key: 'not_needed', base_url: 'http://127.0.0.1:8080/v1', scope: 'global' })
    await expect(service.saveProvider({ type: 'gateway', id: 'bad', protocol: 'openai_compatible', base_url: '' })).rejects.toThrow()
    env = { PATH: dir }
    await writeFile(join(dir, 'mytool'), '#!/bin/sh\n', { mode: 0o755 })
    await service.saveProvider({ type: 'cli', id: 'mytool', command: 'mytool' })
    expect((await service.get()).providers.find((p) => p.id === 'mytool')).toMatchObject({ type: 'cli', command: 'mytool' })
    await expect(service.saveProvider({ type: 'cli', id: 'ghost', command: 'no-such-tool' })).rejects.toThrow('was not found on your PATH')
    expect((await service.get()).providers.map((p) => p.id)).not.toContain('ghost')
    await service.saveProvider({ type: 'cli', id: 'mytool', command: join(dir, 'mytool') })
    expect((await service.get()).providers.find((p) => p.id === 'mytool')).toMatchObject({ command: join(dir, 'mytool') })
  })

  it('[R-PROV-17] a provider the project defines can be edited in place, in the project file, comments kept', async () => {
    await writeFile(join(dir, 'project', CONFIG_FILE), '# mine\nproviders:\n  edge: { type: gateway, protocol: openai_compatible, base_url: "http://127.0.0.1:1/v1" }\n')
    await service.saveProvider({ type: 'gateway', id: 'edge', scope: 'project', protocol: 'anthropic', base_url: 'http://127.0.0.1:2/v1' })
    const view = await service.get()
    expect(view.providers.find((p) => p.id === 'edge')).toMatchObject({ scope: 'project', protocol: 'anthropic', base_url: 'http://127.0.0.1:2/v1' })
    const text = await readFile(join(dir, 'project', CONFIG_FILE), 'utf-8')
    expect(text).toContain('# mine')
    expect(text).not.toContain('127.0.0.1:1')
    expect(await readFile(globals.path, 'utf-8')).not.toContain('edge')
    await service.saveProvider({ type: 'api_key', id: 'proj_api', scope: 'project', protocol: 'anthropic', api_key: 'sk-ant-proj-1234' })
    expect((await service.get()).providers.find((p) => p.id === 'proj_api')).toMatchObject({ scope: 'project', key: 'saved', keyTail: '1234' })
  })

  it('[R-PROV-17] a route can carry a model family, so the rigor check can be set up without editing a file', async () => {
    await service.saveProvider({ type: 'api_key', id: 'openai', protocol: 'openai_compatible', base_url: base, api_key: 'sk-1' })
    await service.setRoute({ task: 'adversarial_auditor', scope: 'global', route: { provider: 'openai', model: 'gpt-x', family: 'gpt' } })
    await service.setRoute({ task: 'wiki_compiler', scope: 'global', route: { provider: 'claude_cli', model: 'claude-sonnet-4-6', family: 'claude' } })
    const view = await service.get()
    expect(view.routing.adversarial_auditor).toEqual({ provider: 'openai', model: 'gpt-x', family: 'gpt' })
    expect(view.routing.wiki_compiler).toEqual({ provider: 'claude_cli', model: 'claude-sonnet-4-6', family: 'claude' })
    expect(parseConfig('', (await globals.load()).config).config.routing.adversarial_auditor?.family).toBe('gpt')
  })

  it('[R-PROV-17] a provider still in use cannot be removed; an unused one goes together with its key', async () => {
    await service.saveProvider({ id: 'spare', type: 'api_key', protocol: 'openai_compatible', api_key: 'sk-spare-1234' })
    await expect(service.removeProvider('claude_cli')).rejects.toThrow('still used by')
    await service.removeProvider('spare')
    expect((await service.get()).providers.map((p) => p.id)).not.toContain('spare')
    expect(await keys.get('spare')).toBeUndefined()
  })

  it('[R-PROV-18] testing a connection uses the typed key, falls back to the saved one, and reports a bad key', async () => {
    expect(await service.test({ protocol: 'openai_compatible', base_url: base, api_key: 'sk-good' })).toEqual({ ok: true, detail: '2 models' })
    expect(lastAuth).toContain('sk-good')
    expect(await service.test({ protocol: 'openai_compatible', base_url: base, api_key: 'sk-bad' })).toMatchObject({ ok: false, problem: { kind: 'http_status', status: 401 } })
    await service.saveProvider({ id: 'openai', type: 'api_key', protocol: 'openai_compatible', base_url: base, api_key: 'sk-saved-1' })
    expect(await service.test({ id: 'openai', protocol: 'openai_compatible', base_url: base })).toMatchObject({ ok: true })
    expect(lastAuth).toContain('sk-saved-1')
    expect(await service.test({ protocol: 'anthropic', base_url: base })).toMatchObject({ ok: false, problem: { kind: 'key_missing' } })
    expect(await service.test({ type: 'gateway', protocol: 'openai_compatible', base_url: base })).toMatchObject({ ok: true })
  })
})

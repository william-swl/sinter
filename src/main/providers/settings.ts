import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, parseDocument } from 'yaml'
import { TASK_TYPES, type GlobalConfig } from '../../shared/schema'
import {
  SaveProviderSchema,
  SetRouteSchema,
  TestProviderSchema,
  type ProviderEntry,
  type RouteEntry,
  type SettingsView,
  type TestResult
} from '../../shared/settings'
import type { Writer } from '../fs/writer'
import { CONFIG_FILE } from '../workspace/config'
import { createHttpProvider } from './http'
import type { GlobalProviders } from './global-config'
import type { KeyStore } from './keystore'

export interface SettingsDeps {
  globals: GlobalProviders
  keys: KeyStore
  env: () => Promise<NodeJS.ProcessEnv>
  /** The open project, if any. */
  project: () => { root: string; writer: Writer } | null
  /** Called after anything changed so routers and project configs are rebuilt. */
  changed: () => Promise<void>
}

const routeOf = (r: { provider: string; model: string; family?: string | undefined }): RouteEntry => ({
  provider: r.provider,
  model: r.model,
  ...(r.family ? { family: r.family } : {})
})

/** R-PROV-17 / R-PROV-18: providers, routing and API keys edited from the Settings dialog. */
export class SettingsService {
  constructor(private readonly deps: SettingsDeps) {}

  private async projectRouting(): Promise<Record<string, unknown> | null> {
    const project = this.deps.project()
    if (!project) return null
    try {
      const raw = parse(await readFile(join(project.root, CONFIG_FILE), 'utf-8')) as { routing?: Record<string, unknown> } | null
      return raw?.routing && typeof raw.routing === 'object' ? raw.routing : {}
    } catch {
      return {}
    }
  }

  async get(): Promise<SettingsView> {
    const { config, errors } = await this.deps.globals.load()
    const env = await this.deps.env()
    const providers: ProviderEntry[] = []
    for (const [id, p] of Object.entries(config.providers)) {
      if (p.type === 'cli') providers.push({ id, type: 'cli', command: p.command, key: 'not_needed' })
      else if (p.type === 'gateway') providers.push({ id, type: 'gateway', protocol: p.protocol, base_url: p.base_url, key: 'not_needed' })
      else {
        const tail = await this.deps.keys.tail(id)
        const fromEnv = !!p.api_key_env && !!env[p.api_key_env]
        providers.push({
          id,
          type: 'api_key',
          protocol: p.protocol,
          ...(p.base_url ? { base_url: p.base_url } : {}),
          ...(p.api_key_env ? { api_key_env: p.api_key_env } : {}),
          key: fromEnv ? 'env' : tail ? 'saved' : 'none',
          ...(tail ? { keyTail: tail } : {})
        })
      }
    }
    const overrides = await this.projectRouting()
    return {
      secure: this.deps.keys.available,
      providers,
      routing: Object.fromEntries(Object.entries(config.routing).map(([t, r]) => [t, routeOf(r!)])),
      overrides: overrides
        ? Object.fromEntries(
            Object.entries(overrides)
              .filter(([t, r]) => (TASK_TYPES as readonly string[]).includes(t) && r && typeof r === 'object')
              .map(([t, r]) => [t, routeOf(r as RouteEntry)])
          )
        : null,
      tasks: TASK_TYPES,
      errors
    }
  }

  async saveProvider(input: unknown): Promise<void> {
    const v = SaveProviderSchema.parse(input)
    const { config } = await this.deps.globals.load()
    const existing = config.providers[v.id]
    if (existing && existing.type === 'cli') throw new Error(`"${v.id}" is a command-line tool and cannot be changed here`)
    const next: GlobalConfig = {
      ...config,
      providers: {
        ...config.providers,
        [v.id]:
          v.type === 'gateway'
            ? { type: 'gateway', protocol: v.protocol, base_url: v.base_url ?? '' }
            : {
                type: 'api_key',
                protocol: v.protocol,
                ...(v.base_url ? { base_url: v.base_url } : {}),
                ...(existing?.type === 'api_key' && existing.api_key_env ? { api_key_env: existing.api_key_env } : {})
              }
      }
    }
    // The key first: if it cannot be stored securely nothing else changes.
    if (v.type === 'api_key' && v.api_key?.trim()) await this.deps.keys.set(v.id, v.api_key)
    await this.deps.globals.save(next)
    await this.deps.changed()
  }

  async removeProvider(id: string): Promise<void> {
    const { config } = await this.deps.globals.load()
    const used = Object.entries(config.routing)
      .filter(([, r]) => r?.provider === id)
      .map(([t]) => t)
    if (used.length) throw new Error(`"${id}" is still used by ${used.join(', ')}; route those tasks elsewhere first`)
    const providers = { ...config.providers }
    delete providers[id]
    await this.deps.globals.save({ ...config, providers })
    await this.deps.keys.remove(id)
    await this.deps.changed()
  }

  async setRoute(input: unknown): Promise<void> {
    const v = SetRouteSchema.parse(input)
    const { config } = await this.deps.globals.load()
    if (v.route && !(v.route.provider in config.providers)) throw new Error(`Unknown provider "${v.route.provider}"`)
    if (v.scope === 'global') {
      const routing = { ...config.routing }
      if (v.route) routing[v.task] = routeOf(v.route)
      else delete routing[v.task]
      await this.deps.globals.save({ ...config, routing })
    } else {
      const project = this.deps.project()
      if (!project) throw new Error('No project is open')
      const text = await readFile(join(project.root, CONFIG_FILE), 'utf-8').catch(() => '')
      const doc = parseDocument(text)
      if (v.route) doc.setIn(['routing', v.task], doc.createNode(routeOf(v.route), { flow: true } as never))
      else doc.deleteIn(['routing', v.task])
      const routing = doc.getIn(['routing']) as { items?: unknown[] } | null | undefined
      if (routing && Array.isArray(routing.items) && routing.items.length === 0) doc.deleteIn(['routing'])
      await project.writer.commit([{ path: CONFIG_FILE, content: String(doc) }], { actor: 'user', reason: `routing ${v.task}` })
    }
    await this.deps.changed()
  }

  /** Calls the provider's model list with the key typed in (or the saved / environment one). Nothing is stored. */
  async test(input: unknown): Promise<TestResult> {
    const v = TestProviderSchema.parse(input)
    let key = v.api_key?.trim()
    if (!key && v.id) {
      const { config } = await this.deps.globals.load()
      const p = config.providers[v.id]
      const envName = p?.type === 'api_key' ? p.api_key_env : undefined
      key = (envName ? (await this.deps.env())[envName] : undefined) || (await this.deps.keys.get(v.id))
    }
    if (!key) return { ok: false, detail: 'No API key', problem: { kind: 'key_missing', env: '' } }
    const provider = createHttpProvider({ id: v.id ?? 'test', type: 'gateway', protocol: v.protocol, ...(v.base_url ? { baseURL: v.base_url } : {}), apiKey: async () => key })
    const result = await provider.healthCheck()
    return { ok: result.ok, detail: result.detail ?? '', ...(result.problem ? { problem: result.problem } : {}) }
  }
}

import { cliDialect } from '../../shared/cli-dialect'
import { cliModels } from './cli-models'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, parseDocument } from 'yaml'
import { ProviderConfigSchema, TASK_TYPES, type ProviderConfig } from '../../shared/schema'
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
import { readOptional } from '../fs/read'
import { CONFIG_FILE } from '../workspace/config'
import { createHttpProvider } from './http'
import { commandExists } from './command'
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

  private async projectRaw(): Promise<{ routing: Record<string, unknown>; providers: Record<string, unknown> } | null> {
    const project = this.deps.project()
    if (!project) return null
    try {
      const raw = parse(await readFile(join(project.root, CONFIG_FILE), 'utf-8')) as { routing?: unknown; providers?: unknown } | null
      const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
      return { routing: obj(raw?.routing), providers: obj(raw?.providers) }
    } catch {
      return { routing: {}, providers: {} }
    }
  }

  private async entry(id: string, p: ProviderConfig, scope: 'global' | 'project', env: NodeJS.ProcessEnv): Promise<ProviderEntry> {
    if (p.type === 'cli') {
      const dialect = cliDialect(p.command)
      return { id, type: 'cli', command: p.command, dialect, models: await cliModels(dialect, env), key: 'not_needed', scope }
    }
    if (p.type === 'gateway') return { id, type: 'gateway', protocol: p.protocol, base_url: p.base_url, key: 'not_needed', scope }
    const tail = await this.deps.keys.tail(id)
    const fromEnv = !!p.api_key_env && !!env[p.api_key_env]
    return {
      id,
      type: 'api_key',
      protocol: p.protocol,
      ...(p.base_url ? { base_url: p.base_url } : {}),
      ...(p.api_key_env ? { api_key_env: p.api_key_env } : {}),
      key: fromEnv ? 'env' : tail ? 'saved' : 'none',
      ...(tail ? { keyTail: tail } : {}),
      scope
    }
  }

  async get(): Promise<SettingsView> {
    const { config, errors } = await this.deps.globals.load()
    const env = await this.deps.env()
    const project = await this.projectRaw()
    const own = new Map<string, ProviderConfig>()
    for (const [id, raw] of Object.entries(project?.providers ?? {})) {
      const parsed = ProviderConfigSchema.safeParse(raw)
      if (parsed.success) own.set(id, parsed.data)
    }
    const providers: ProviderEntry[] = []
    for (const [id, p] of Object.entries(config.providers)) if (!own.has(id)) providers.push(await this.entry(id, p, 'global', env))
    for (const [id, p] of own) providers.push(await this.entry(id, p, 'project', env))
    return {
      secure: this.deps.keys.available,
      providers,
      routing: Object.fromEntries(Object.entries(config.routing).map(([t, r]) => [t, routeOf(r!)])),
      overrides: project
        ? Object.fromEntries(
            Object.entries(project.routing)
              .filter(([t, r]) => (TASK_TYPES as readonly string[]).includes(t) && r && typeof r === 'object')
              .map(([t, r]) => [t, routeOf(r as RouteEntry)])
          )
        : null,
      tasks: TASK_TYPES,
      errors
    }
  }

  /** Drops this project's own providers and routing, so it follows the shared settings again. */
  async useSharedSettings(): Promise<void> {
    const project = this.deps.project()
    if (!project) throw new Error('No project is open')
    const text = (await readOptional(join(project.root, CONFIG_FILE))) ?? ''
    const doc = parseDocument(text)
    doc.deleteIn(['providers'])
    doc.deleteIn(['routing'])
    await project.writer.commit([{ path: CONFIG_FILE, content: String(doc) }], { actor: 'user', reason: 'use shared provider settings' })
    await this.deps.changed()
  }

  async saveProvider(input: unknown): Promise<void> {
    const v = SaveProviderSchema.parse(input)
    const config: ProviderConfig =
      v.type === 'cli'
        ? { type: 'cli', command: v.command }
        : v.type === 'gateway'
          ? { type: 'gateway', protocol: v.protocol, base_url: v.base_url }
          : { type: 'api_key', protocol: v.protocol, ...(v.base_url ? { base_url: v.base_url } : {}) }
    if (v.type === 'cli' && !(await commandExists(v.command, await this.deps.env()))) throw new Error(`Command "${v.command}" was not found on your PATH`)
    // The key first: if it cannot be stored securely nothing else changes. If the settings then fail to save, the previous key is put back.
    const undoKey = v.type === 'api_key' && v.api_key?.trim() ? await this.deps.keys.set(v.id, v.api_key) : null
    try {
      if (v.scope === 'project') await this.saveProjectProvider(v.id, config)
      else {
        await this.deps.globals.update((global) => {
          const existing = global.providers[v.id]
          // An environment variable name set by hand in the file survives an edit made here.
          const keep = config.type === 'api_key' && existing?.type === 'api_key' && existing.api_key_env ? { api_key_env: existing.api_key_env } : {}
          return { ...global, providers: { ...global.providers, [v.id]: { ...config, ...keep } as ProviderConfig } }
        })
      }
    } catch (e) {
      await undoKey?.().catch(() => undefined)
      throw e
    }
    await this.deps.changed()
  }

  /** A provider this project defines for itself (R-PROV-17): written into its config.yaml, comments kept. */
  private async saveProjectProvider(id: string, config: ProviderConfig): Promise<void> {
    const project = this.deps.project()
    if (!project) throw new Error('No project is open')
    const text = (await readOptional(join(project.root, CONFIG_FILE))) ?? ''
    const doc = parseDocument(text)
    const raw = ((await this.projectRaw())?.providers[id] ?? {}) as { api_key_env?: unknown }
    const keep = config.type === 'api_key' && typeof raw.api_key_env === 'string' ? { api_key_env: raw.api_key_env } : {}
    doc.setIn(['providers', id], doc.createNode({ ...config, ...keep }))
    await project.writer.commit([{ path: CONFIG_FILE, content: String(doc) }], { actor: 'user', reason: `project provider ${id}` })
  }

  async removeProvider(id: string): Promise<void> {
    // A provider this project defines for itself is removed from the project, which brings back a shared one of the same name.
    const project = this.deps.project()
    if ((await this.projectRaw())?.providers[id] !== undefined && project) {
      const text = await readFile(join(project.root, CONFIG_FILE), 'utf-8')
      const doc = parseDocument(text)
      doc.deleteIn(['providers', id])
      const providers = doc.getIn(['providers']) as { items?: unknown[] } | null | undefined
      if (providers && Array.isArray(providers.items) && providers.items.length === 0) doc.deleteIn(['providers'])
      const projectUses = Object.entries((await this.projectRaw())?.routing ?? {})
        .filter(([, r]) => (r as { provider?: unknown } | null)?.provider === id)
        .map(([t]) => t)
      if (projectUses.length) throw new Error(`"${id}" is still used by ${projectUses.join(', ')}; route those tasks elsewhere first`)
      await project.writer.commit([{ path: CONFIG_FILE, content: String(doc) }], { actor: 'user', reason: `remove project provider ${id}` })
      // A key saved for a provider that only this project defined has no owner left; a shared provider of the same name keeps its key.
      // A providers.yaml that cannot be read says nothing about which keys are still wanted: nothing is deleted then.
      const globalNow = await this.deps.globals.load()
      if (globalNow.errors.length === 0 && !globalNow.config.providers[id]) await this.deps.keys.remove(id)
      return this.deps.changed()
    }
    const own = (await this.projectRaw())?.routing ?? {}
    await this.deps.globals.update((config) => {
      const used = [
        ...Object.entries(config.routing)
          .filter(([, r]) => r?.provider === id)
          .map(([t]) => t),
        ...Object.entries(own)
          .filter(([, r]) => (r as { provider?: unknown } | null)?.provider === id)
          .map(([t]) => `${t} (this project)`)
      ]
      if (used.length) throw new Error(`"${id}" is still used by ${used.join(', ')}; route those tasks elsewhere first`)
      const providers = { ...config.providers }
      delete providers[id]
      return { ...config, providers }
    })
    await this.deps.keys.remove(id)
    await this.deps.changed()
  }

  async setRoute(input: unknown): Promise<void> {
    const v = SetRouteSchema.parse(input)
    const { config } = await this.deps.globals.load()
    const own = v.scope === 'project' ? ((await this.projectRaw())?.providers ?? {}) : {}
    if (v.route && !(v.route.provider in config.providers) && !(v.route.provider in own)) throw new Error(`Unknown provider "${v.route.provider}"`)
    if (v.scope === 'global') {
      await this.deps.globals.update((current) => {
        const routing = { ...current.routing }
        if (v.route) routing[v.task] = routeOf(v.route)
        else delete routing[v.task]
        return { ...current, routing }
      })
    } else {
      const project = this.deps.project()
      if (!project) throw new Error('No project is open')
      const text = (await readOptional(join(project.root, CONFIG_FILE))) ?? ''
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
    // A gateway takes no key; any placeholder will do for the model-list request.
    let key = v.type === 'gateway' ? 'sk-local-gateway' : v.api_key?.trim()
    if (!key && v.id) {
      const { config } = await this.deps.globals.load()
      const mine = ProviderConfigSchema.safeParse((await this.projectRaw())?.providers[v.id])
      const p = mine.success ? mine.data : config.providers[v.id]
      const envName = p?.type === 'api_key' ? p.api_key_env : undefined
      key = (envName ? (await this.deps.env())[envName] : undefined) || (await this.deps.keys.get(v.id))
    }
    if (!key) return { ok: false, detail: 'No API key', problem: { kind: 'key_missing', env: '' } }
    const provider = createHttpProvider({ id: v.id ?? 'test', type: 'gateway', protocol: v.protocol, ...(v.base_url ? { baseURL: v.base_url } : {}), apiKey: async () => key })
    const result = await provider.healthCheck()
    return { ok: result.ok, detail: result.detail ?? '', ...(result.problem ? { problem: result.problem } : {}) }
  }
}

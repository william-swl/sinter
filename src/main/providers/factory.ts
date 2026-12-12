import type { Config } from '../../shared/schema'
import { createCliProvider } from './cli'
import { createHttpProvider } from './http'
import type { ModelProvider } from './types'

/** Build one ModelProvider per `providers.<id>` entry of config.yaml. */
export function createProviders(config: Config, env: () => Promise<NodeJS.ProcessEnv>): Map<string, ModelProvider> {
  const providers = new Map<string, ModelProvider>()
  for (const [id, p] of Object.entries(config.providers)) {
    if (p.type === 'cli') providers.set(id, createCliProvider({ id, command: p.command, env }))
    else if (p.type === 'gateway') providers.set(id, createHttpProvider({ id, type: 'gateway', protocol: p.protocol, baseURL: p.base_url }))
    else
      providers.set(
        id,
        createHttpProvider({
          id,
          type: 'api_key',
          protocol: p.protocol,
          apiKeyEnv: p.api_key_env,
          apiKey: async () => (await env())[p.api_key_env] || undefined,
          ...(p.base_url ? { baseURL: p.base_url } : {})
        })
      )
  }
  return providers
}

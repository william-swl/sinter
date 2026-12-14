import type { Config } from '../../shared/schema'
import { createCliProvider } from './cli'
import { createHttpProvider } from './http'
import type { ModelProvider } from './types'

/** Build one ModelProvider per `providers.<id>` entry of config.yaml. */
/** The saved keys, as the factory needs them (R-PROV-18). */
export interface KeySource {
  get(id: string): Promise<string | undefined>
}

export function createProviders(config: Config, env: () => Promise<NodeJS.ProcessEnv>, keys?: KeySource): Map<string, ModelProvider> {
  const providers = new Map<string, ModelProvider>()
  for (const [id, p] of Object.entries(config.providers)) {
    if (p.type === 'cli') providers.set(id, createCliProvider({ id, command: p.command, env, firstOutputMs: config.execution.cli_first_output_ms, totalMs: config.execution.cli_total_ms }))
    else if (p.type === 'gateway') providers.set(id, createHttpProvider({ id, type: 'gateway', protocol: p.protocol, baseURL: p.base_url }))
    else
      providers.set(
        id,
        createHttpProvider({
          id,
          type: 'api_key',
          protocol: p.protocol,
          ...(p.api_key_env ? { apiKeyEnv: p.api_key_env } : {}),
          // R-PROV-18: an environment variable wins over the key saved in Settings.
          apiKey: async () => (p.api_key_env ? (await env())[p.api_key_env] : undefined) || (await keys?.get(id)) || undefined,
          ...(p.base_url ? { baseURL: p.base_url } : {})
        })
      )
  }
  return providers
}

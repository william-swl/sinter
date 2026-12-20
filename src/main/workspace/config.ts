import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { DetectedCli } from '../../shared/settings'
import { ConfigSchema, GlobalConfigSchema, type Config, type GlobalConfig } from '../../shared/schema'

export const CONFIG_FILE = '.workbench/config.yaml'

/** R-PROV-17: written to `~/.workbench/providers.yaml` the first time the app runs; edited in Settings. */
export const DEFAULT_PROVIDERS_YAML = `providers:
  claude_cli:
    type: "cli"
    command: "claude"
  codex_cli:
    type: "cli"
    command: "codex"
  direct_api:
    type: "api_key"
    protocol: "anthropic"
    api_key_env: "ANTHROPIC_API_KEY"
  # A local or hosted OpenAI-compatible gateway, if you run one:
  # my_gateway:
  #   type: "gateway"
  #   protocol: "openai_compatible"
  #   base_url: "http://127.0.0.1:8080/v1"

routing:
  chat_primary:       { provider: "claude_cli", model: "claude-opus-4-6" }
  queue_resolver:     { provider: "claude_cli", model: "claude-haiku-4-5" }
  wiki_compiler:      { provider: "claude_cli", model: "claude-sonnet-4-6" }
  session_summarizer: { provider: "claude_cli", model: "claude-haiku-4-5" }
  raw_router:         { provider: "claude_cli", model: "claude-haiku-4-5" }
  # Scanned PDFs only: the Claude CLI and Codex both take images; direct_api needs ANTHROPIC_API_KEY.
  pdf_vision:         { provider: "direct_api", model: "claude-sonnet-4-6" }
  # Optional auditors for claims (v0.1.3). Declare each model's family explicitly; the rigor check
  # refuses to run when its family is missing or equals wiki_compiler's.
  # evidence_auditor:    { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }
  # adversarial_auditor: { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }
`

const ROUTED_TASKS = ['chat_primary', 'queue_resolver', 'wiki_compiler', 'session_summarizer', 'raw_router', 'pdf_vision'] as const

/**
 * R-PROV-27: the first providers.yaml, from what was found on this machine. A tool that is installed (the signed-in one with a model list first, `claude` before `codex`) takes every task with its own default model;
 * when none is installed the providers are listed and no task is routed, so Settings shows what to do instead of a route that fails.
 */
export function providersYamlFor(detected: DetectedCli[]): string {
  const modelOf = (d: DetectedCli) => d.defaultModel ?? d.models[0]?.id ?? (d.dialect === 'claude' ? 'sonnet' : null)
  const pick = detected
    .filter((d) => d.installed && modelOf(d))
    .sort((a, b) => Number(b.authStatus === 'ready') - Number(a.authStatus === 'ready') || Number(b.models.length > 0) - Number(a.models.length > 0) || (a.dialect === 'claude' ? -1 : 1))[0]
  const providers = DEFAULT_PROVIDERS_YAML.slice(0, DEFAULT_PROVIDERS_YAML.indexOf('\nrouting:'))
  if (!pick) return `${providers}\nrouting: {}\n`
  const routes = ROUTED_TASKS.map((t) => `  ${t}: { provider: "${pick.id}", model: ${JSON.stringify(modelOf(pick))} }`).join('\n')
  return `${providers}\nrouting:\n${routes}\n`
}

/** Default config written into new workspaces (roadmap §2.3). Providers and routing live in the global file; a project only overrides. */
export const DEFAULT_CONFIG_YAML = `# Providers and the default routing are shared by all projects (Settings → AI providers).
# To use another provider for one task in this project only, override it here:
# routing:
#   chat_primary: { provider: "direct_api", model: "claude-opus-4-6" }

execution:
  compile_debounce_ms: 90000      # merge window for consecutive turns of one session
  cli_first_output_ms: 90000      # stop a CLI call that prints nothing for this long (0 = no limit)
  cli_total_ms: 600000            # stop a CLI call that takes this long in all (0 = no limit)
  max_concurrency: 3              # max parallel background model calls
  max_retries: 2                  # retries per call
  circuit_breaker:
    consecutive_failures: 4       # pause background tasks after this many failed calls in a row
    max_tokens_per_10min: 300000  # background token budget per 10-minute window

observability:
  log_full_prompts: false
  retention_days: 7
  max_log_size_mb: 200
`

export interface LoadedConfig {
  config: Config
  errors: string[]
}

export const DEFAULT_GLOBAL: GlobalConfig = GlobalConfigSchema.parse(parse(DEFAULT_PROVIDERS_YAML))

const defaultConfig = (global: GlobalConfig): Config => mergeConfig(parse(DEFAULT_CONFIG_YAML), global)

/** R-PROV-17: the project file overrides the global one entry by entry; both are validated together. */
function mergeConfig(project: unknown, global: GlobalConfig): Config {
  const p = (project ?? {}) as { providers?: object; routing?: object }
  return ConfigSchema.parse({ ...p, providers: { ...global.providers, ...p.providers }, routing: { ...global.routing, ...p.routing } })
}

/** R-FS-10: parse config.yaml on top of the global providers; any problem falls back to the default config and is reported. */
export function parseConfig(text: string, global: GlobalConfig = DEFAULT_GLOBAL): LoadedConfig {
  let raw: unknown
  try {
    raw = parse(text) ?? {}
  } catch (e) {
    return { config: defaultConfig(global), errors: [`config.yaml: invalid YAML (${(e as Error).message.split('\n')[0]})`] }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { config: defaultConfig(global), errors: ['config.yaml: the top level must be a mapping'] }
  const p = (raw ?? {}) as { providers?: object; routing?: object }
  const result = ConfigSchema.safeParse({ ...(raw as object), providers: { ...global.providers, ...p.providers }, routing: { ...global.routing, ...p.routing } })
  if (result.success) return { config: result.data, errors: [] }
  return {
    config: defaultConfig(global),
    errors: result.error.issues.map((i) => `config.yaml: ${i.path.join('.') || '(root)'}: ${i.message}`)
  }
}

export async function loadConfig(root: string, global: GlobalConfig = DEFAULT_GLOBAL): Promise<LoadedConfig> {
  try {
    return parseConfig(await readFile(join(root, CONFIG_FILE), 'utf-8'), global)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    const why = code === 'ENOENT' ? 'file is missing, using defaults' : `cannot be read (${code ?? (e as Error).message}), using defaults`
    return { config: defaultConfig(global), errors: [`config.yaml: ${why}`] }
  }
}

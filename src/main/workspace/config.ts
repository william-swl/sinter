import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { ConfigSchema, type Config } from '../../shared/schema'

export const CONFIG_FILE = '.workbench/config.yaml'

/** Default config written into new workspaces (roadmap §2.3). */
export const DEFAULT_CONFIG_YAML = `providers:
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
  # Scanned PDFs only. The Claude CLI takes no images, so this needs ANTHROPIC_API_KEY (or route it to codex_cli / a gateway).
  pdf_vision:         { provider: "direct_api", model: "claude-sonnet-4-6" }
  # Optional auditors for claims (v0.1.3). Declare each model's family explicitly; the rigor check
  # refuses to run when its family is missing or equals wiki_compiler's.
  # evidence_auditor:    { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }
  # adversarial_auditor: { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }

execution:
  compile_debounce_ms: 90000      # merge window for consecutive turns of one session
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

const DEFAULT_CONFIG = ConfigSchema.parse(parse(DEFAULT_CONFIG_YAML))

/** R-FS-10: parse config.yaml; any problem falls back to the full default config and is reported. */
export function parseConfig(text: string): LoadedConfig {
  let raw: unknown
  try {
    raw = parse(text) ?? {}
  } catch (e) {
    return { config: DEFAULT_CONFIG, errors: [`config.yaml: invalid YAML (${(e as Error).message.split('\n')[0]})`] }
  }
  const result = ConfigSchema.safeParse(raw)
  if (result.success) return { config: result.data, errors: [] }
  return {
    config: DEFAULT_CONFIG,
    errors: result.error.issues.map((i) => `config.yaml: ${i.path.join('.') || '(root)'}: ${i.message}`)
  }
}

export async function loadConfig(root: string): Promise<LoadedConfig> {
  try {
    return parseConfig(await readFile(join(root, CONFIG_FILE), 'utf-8'))
  } catch {
    return { config: DEFAULT_CONFIG, errors: ['config.yaml: file is missing, using defaults'] }
  }
}

import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CliDialect } from '../../shared/cli-dialect'
import type { DetectedCli } from '../../shared/settings'
import { cliModels } from './cli-models'
import { resolveCommand } from './command'

export interface DetectOptions {
  home?: string
  platform?: NodeJS.Platform
  /** Runs `<file> --version`; replaced in tests. */
  version?: (file: string, env: NodeJS.ProcessEnv) => Promise<string | null>
  log?: (m: string) => void
}

const TOOLS = [
  { dialect: 'claude', id: 'claude_cli', command: 'claude' },
  { dialect: 'codex', id: 'codex_cli', command: 'codex' }
] as const

const exists = (path: string) => access(path).then(() => true, () => false)

/** ENOENT is an absent file; anything else is logged and read as nothing, and no file is ever written. */
async function readText(file: string, log: (m: string) => void): Promise<string | null> {
  try {
    return await readFile(file, 'utf-8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') log(`cli detect: cannot read ${file} (${code ?? (e as Error).message})`)
    return null
  }
}

/** The first line of `<file> --version`, or null when it does not answer in time. */
const runVersion = (file: string, env: NodeJS.ProcessEnv) =>
  new Promise<string | null>((resolve) => {
    execFile(file, ['--version'], { env, timeout: 5000, windowsHide: true }, (error, stdout) => resolve(error ? null : (stdout.trim().split('\n')[0] ?? null) || null))
  })

/** Codex: the top-level `model = "…"` of config.toml (what comes after the first `[table]` belongs to a table, not to the default). */
export function codexDefaultModel(toml: string): string | null {
  for (const line of toml.split('\n')) {
    if (/^\s*\[/.test(line)) return null
    const m = /^\s*model\s*=\s*"([^"]+)"/.exec(line)
    if (m) return m[1]!
  }
  return null
}

async function authOf(dialect: CliDialect, env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform, log: (m: string) => void): Promise<DetectedCli['authStatus']> {
  if (dialect === 'codex') {
    if (env.OPENAI_API_KEY) return 'ready'
    return (await exists(join(env.CODEX_HOME || join(home, '.codex'), 'auth.json'))) ? 'ready' : 'unauthenticated'
  }
  if (env.ANTHROPIC_API_KEY) return 'ready'
  const dir = env.CLAUDE_CONFIG_DIR || join(home, '.claude')
  if (await exists(join(dir, '.credentials.json'))) return 'ready'
  const account = await readText(join(env.CLAUDE_CONFIG_DIR || home, '.claude.json'), log)
  try {
    if (account && (JSON.parse(account) as { oauthAccount?: unknown }).oauthAccount) return 'ready'
  } catch {
    log('cli detect: .claude.json is damaged')
  }
  // On macOS the login is in the keychain, which is not read from here.
  return platform === 'darwin' ? 'unknown' : 'unauthenticated'
}

async function defaultModelOf(dialect: CliDialect, env: NodeJS.ProcessEnv, home: string, log: (m: string) => void): Promise<string | null> {
  if (dialect === 'codex') {
    const text = await readText(join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'), log)
    return text ? codexDefaultModel(text) : null
  }
  const text = await readText(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json'), log)
  if (!text) return null
  try {
    const model = (JSON.parse(text) as { model?: unknown }).model
    return typeof model === 'string' && model ? model : null
  } catch {
    log('cli detect: settings.json is damaged')
    return null
  }
}

/** R-PROV-27: looks for `claude` and `codex` on the PATH and reads what each one keeps locally: version, login, default model, model list. */
export async function detectClis(env: NodeJS.ProcessEnv, opts: DetectOptions = {}): Promise<DetectedCli[]> {
  const home = opts.home ?? homedir()
  const log = opts.log ?? console.warn
  return Promise.all(
    TOOLS.map(async (tool): Promise<DetectedCli> => {
      const file = await resolveCommand(tool.command, env, opts.platform)
      if (!file) return { ...tool, installed: false, version: null, authStatus: 'unknown', defaultModel: null, models: [], cacheMissing: false }
      const [version, authStatus, defaultModel, listed] = await Promise.all([
        (opts.version ?? runVersion)(file, env),
        authOf(tool.dialect, env, home, opts.platform ?? process.platform, log),
        defaultModelOf(tool.dialect, env, home, log),
        cliModels(tool.dialect, env, log, home)
      ])
      const ids = defaultModel && !listed.includes(defaultModel) ? [defaultModel, ...listed] : listed
      return {
        ...tool,
        command: file,
        installed: true,
        version,
        authStatus,
        defaultModel,
        models: ids.map((id) => (id === defaultModel ? { id, isDefault: true } : { id })),
        cacheMissing: listed.length === 0
      }
    })
  )
}

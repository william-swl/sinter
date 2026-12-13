import { execFile } from 'node:child_process'

/** R-PROV-10: capture the user's login-shell environment once, so GUI launches still find Homebrew/nvm tools and API keys. */

const BEGIN = '__SINTER_ENV_BEGIN__'
const END = '__SINTER_ENV_END__'

export interface ShellEnvOptions {
  shell?: string
  timeoutMs?: number
  base?: NodeJS.ProcessEnv
}

/** Parse `env -0` output found between the markers; noise printed by rc files is ignored. */
export function parseEnvOutput(stdout: string): Record<string, string> | null {
  const start = stdout.indexOf(BEGIN)
  const end = stdout.indexOf(END, start + BEGIN.length)
  if (start < 0 || end < 0) return null
  const env: Record<string, string> = {}
  for (const entry of stdout.slice(start + BEGIN.length, end).split('\0')) {
    const eq = entry.indexOf('=')
    if (eq > 0) env[entry.slice(0, eq).replace(/^\n/, '')] = entry.slice(eq + 1)
  }
  return env
}

export function loadLoginShellEnv(opts: ShellEnvOptions = {}): Promise<NodeJS.ProcessEnv> {
  const base = opts.base ?? process.env
  const shell = opts.shell ?? base['SHELL'] ?? '/bin/zsh'
  return new Promise((resolve) => {
    // csh and tcsh accept `-l` only as the sole option, so they get an interactive shell without it.
    const script = `printf '${BEGIN}'; /usr/bin/env -0; printf '${END}'`
    execFile(
      shell,
      /(^|\/)t?csh$/.test(shell) ? ['-ic', script] : ['-ilc', script],
      { timeout: opts.timeoutMs ?? 5000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        const parsed = error ? null : parseEnvOutput(stdout)
        resolve(parsed ? { ...base, ...parsed } : { ...base })
      }
    )
  })
}

let cached: Promise<NodeJS.ProcessEnv> | null = null

/** Forget the cached environment; the next call reads the login shell again (new keys, newly installed tools). */
export function resetLoginShellEnv(): void {
  cached = null
}

/** Cached until `resetLoginShellEnv()`; an explicit provider re-check resets it. */
export function loginShellEnv(): Promise<NodeJS.ProcessEnv> {
  cached ??= loadLoginShellEnv()
  return cached
}

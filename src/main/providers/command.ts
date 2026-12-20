import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

/** R-PROV-27: the file `command` runs as — given as a path, or found on the PATH of `env` (`;` and PATHEXT on Windows, `:` and the execute bit elsewhere); null when there is none. */
export async function resolveCommand(command: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  const windows = platform === 'win32'
  const runnable = (path: string) => access(path, windows ? constants.F_OK : constants.X_OK).then(() => true, () => false)
  const suffixes = windows ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : ['']
  const candidates = (base: string) => suffixes.map((s) => base + s)
  if (command.includes('/') || (windows && command.includes('\\'))) {
    for (const c of candidates(command)) if (await runnable(c)) return c
    return null
  }
  for (const dir of (env.PATH ?? env.Path ?? '').split(windows ? ';' : ':').filter(Boolean)) {
    for (const c of candidates(join(dir, command))) if (await runnable(c)) return c
  }
  return null
}

/** Whether `command` is an executable file, given as a path or found on the PATH of `env`. */
export async function commandExists(command: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  return (await resolveCommand(command, env, platform)) !== null
}

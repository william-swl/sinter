import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

/** Whether `command` is an executable file, given as a path or found on the PATH of `env`. */
export async function commandExists(command: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const runnable = (path: string) => access(path, constants.X_OK).then(() => true, () => false)
  if (command.includes('/')) return runnable(command)
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) if (await runnable(join(dir, command))) return true
  return false
}

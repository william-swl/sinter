import { readFile, stat } from 'node:fs/promises'

const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'

/** the text of a file, or null when it does not exist. Any other failure (permissions, I/O) is thrown, never mistaken for "empty". */
export async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf-8')
  } catch (e) {
    if (missing(e)) return null
    throw e
  }
}

/** whether a path exists; only "not found" counts as absent. */
export async function existsStrict(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (e) {
    if (missing(e)) return false
    throw e
  }
}

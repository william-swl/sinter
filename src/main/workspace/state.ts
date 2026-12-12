import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Writer } from '../fs/writer'

export const STATE = '.workbench/workspace_state.json'
export async function loadState(root: string): Promise<Record<string, unknown>> {
  try {
    const data = JSON.parse(await readFile(join(root, STATE), 'utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* Missing or malformed layouts open with an empty desktop. */
  }
  return {}
}
export function saveState(writer: Writer, state: Record<string, unknown>) {
  return writer.commit([{ path: STATE, content: JSON.stringify(state) + '\n' }], { actor: 'user', reason: 'desktop layout' })
}

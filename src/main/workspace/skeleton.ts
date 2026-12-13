import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildTree } from '../fs/concepts'
import { INDEX_FILE, renderIndex } from '../fs/index-projection'
import { TIMELINE_FILE } from '../history/snapshots'
import { LOGS_DIR } from '../observability/logger'
import { CONFIG_FILE, DEFAULT_CONFIG_YAML } from './config'

/** R-FS-01: every path a workspace must have, with its initial content (null = directory). */
export const SKELETON: ReadonlyArray<[string, string | null]> = [
  ['.workbench/raw_cache', null],
  [LOGS_DIR, null],
  ['raw', null],
  ['concepts', null],
  ['claims', null],
  ['sessions', null],
  [CONFIG_FILE, DEFAULT_CONFIG_YAML],
  ['.workbench/workspace_state.json', '{}\n'],
  ['.workbench/queue.json', '[]\n'],
  ['.workbench/graph.json', '{"nodes":{},"viewport":{"x":0,"y":0,"zoom":1}}\n'],
  [TIMELINE_FILE, ''],
  [INDEX_FILE, renderIndex(buildTree([]))]
]

export class FolderNotEmptyError extends Error {
  constructor() {
    super('The folder is not empty. Use "Open Folder…" to open an existing folder.')
    this.name = 'FolderNotEmptyError'
  }
}

/** R-FS-01: a new workspace needs an empty folder; hidden files such as .DS_Store or .git are allowed. */
export async function assertEmptyFolder(root: string): Promise<void> {
  const visible = (await readdir(root)).filter((n) => !n.startsWith('.'))
  if (visible.length > 0) throw new FolderNotEmptyError()
}

/** R-FS-01 / R-FS-02: create whatever is missing; never touch existing files. Returns created paths. */
export async function ensureSkeleton(root: string): Promise<string[]> {
  const created: string[] = []
  for (const [rel, content] of SKELETON) {
    const abs = join(root, rel)
    const present = await stat(abs).then(() => true, () => false)
    if (present) continue
    if (content === null) {
      await mkdir(abs, { recursive: true })
    } else {
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, content, { flag: 'wx' })
    }
    created.push(rel)
  }
  return created
}

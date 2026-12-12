import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function tempDir(prefix = 'sinter-test-'): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true })
    await writeFile(join(root, rel), content)
  }
}

export function conceptText(fm: Partial<Record<'id' | 'title' | 'parent_id' | 'status' | 'updated_at', string>> & { extra?: string }, body = '') {
  const { id = 'c_01', title = 'Title', parent_id = 'root', status = 'exploring', updated_at = '2026-12-12T00:00:00Z', extra = '' } = fm
  return `---\nid: ${id}\ntitle: ${JSON.stringify(title)}\nparent_id: ${parent_id}\nstatus: ${status}\nupdated_at: "${updated_at}"\n${extra}---\n${body}`
}

/** Poll until `check` passes or time out; for filesystem-watcher tests. */
export async function eventually(check: () => void | Promise<void>, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  for (;;) {
    try {
      await check()
      return
    } catch (e) {
      if (Date.now() - start > timeoutMs) throw e
      await new Promise((r) => setTimeout(r, 25))
    }
  }
}

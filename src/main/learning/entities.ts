import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { ClaimOutcome } from '../../shared/claims'
import type { RawCacheMeta } from '../../shared/schema'
import { AUDIT_DIR } from '../audit/evidence'
import { IMPACT_DIR } from '../audit/impact'
import { readClaimFiles } from '../fs/claims'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type FileChange, type Writer } from '../fs/writer'
import { cachePath, listMetas } from '../ingest/cache'
import { forgetJudgement } from '../sources/judgements'
import type { QueueStore } from './queue-store'
import { clearSearchCache } from '../workspace/search'

const ClaimDeleteSchema = z.object({ id: z.string().regex(/^cl_[0-9A-Za-z]+$/), hash: z.string().min(1) })

/** R-DESK-15: delete a claim (snapshotted, so History can bring it back) together with its audit and impact records. */
export async function deleteClaim(deps: { root: string; writer: Writer; queue: QueueStore }, input: unknown): Promise<ClaimOutcome> {
  const parsed = ClaimDeleteSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const { id, hash } = parsed.data
  const file = (await readClaimFiles(deps.root)).claims.find((c) => c.id === id)?.file
  if (!file) return 'conflict'
  try {
    const current = await readFile(join(deps.root, file), 'utf-8')
    if (sha256(current) !== hash) return 'conflict'
    await deps.writer.commit(
      [{ path: file, content: null, expected: hash }, { path: `${AUDIT_DIR}/${id}.json`, content: null }, { path: `${IMPACT_DIR}/${id}.json`, content: null }],
      { actor: 'user', reason: 'delete claim' }
    )
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
  clearSearchCache(deps.root, file)
  await deps.queue.archiveClaimChallenges(id)
  return 'ok'
}

async function filesUnder(root: string, dir: string): Promise<string[]> {
  const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) out.push(...(e.isDirectory() ? await filesUnder(root, `${dir}/${e.name}`) : [`${dir}/${e.name}`]))
  return out
}

/**
 * R-DESK-15: delete a raw file and what was derived from it. A cache shared with another file (same content) only loses this name;
 * otherwise the whole cache and the source judgement go. Concepts and claims that cite the file are left as written.
 */
export async function deleteRaw(deps: { root: string; writer: Writer; trash?: (absPath: string) => Promise<void> }, file: string): Promise<void> {
  if (!/^raw\/[^/].*$/.test(file) || file.split('/').includes('..')) throw new Error('Only files inside raw/ can be deleted')
  if (!(await stat(join(deps.root, file)).then((s) => s.isFile(), () => false))) throw new Error('The file is already gone')
  // R-DESK-15: the original goes to the system Trash first; if that cannot be done nothing at all is removed.
  if (!deps.trash) throw new Error('The system Trash is not available, so the file was not deleted')
  try {
    await deps.trash(join(deps.root, file))
  } catch (e) {
    throw new Error(`Could not move the file to the Trash, so nothing was deleted: ${(e as Error).message}`, { cause: e })
  }
  let meta: RawCacheMeta | undefined
  let dropDir: string | null
  // A cache shared with another file is rewritten only if it is still what was read; when another name was added meanwhile it is read again.
  for (let attempt = 0; ; attempt++) {
    meta = (await listMetas(deps.root)).find((m) => m.source === file || m.aliases.includes(file))
    const changes: FileChange[] = [{ path: file, content: null }]
    dropDir = null
    if (meta) {
      const names = [meta.source, ...meta.aliases].filter((n) => n !== file)
      if (names.length) {
        const raw = await readFile(join(deps.root, cachePath(meta.id, 'meta.json')), 'utf-8')
        changes.push({ path: cachePath(meta.id, 'meta.json'), content: `${JSON.stringify({ ...meta, source: names[0], aliases: names.slice(1) }, null, 2)}\n`, expected: sha256(raw) })
      } else {
        dropDir = cachePath(meta.id)
        for (const p of await filesUnder(deps.root, dropDir)) changes.push({ path: p, content: null })
      }
    }
    try {
      await deps.writer.commit(changes, { actor: 'user', reason: `delete ${file}` })
      break
    } catch (e) {
      if (!(e instanceof VersionConflict) || attempt >= 2) throw e
    }
  }
  if (dropDir && meta) await forgetJudgement(deps.writer, deps.root, meta.id).catch(() => undefined) // an orphaned judgement is keyed by a cache id that no longer exists: harmless
  if (dropDir) {
    await rm(join(deps.root, dropDir), { recursive: true, force: true })
    clearSearchCache(deps.root, dropDir)
  }
}

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RawCacheMetaSchema, type RawCacheMeta } from '../../shared/schema'

/** R-ING-02 / R-ING-09 */

export const RAW_CACHE_DIR = '.workbench/raw_cache'

export const cacheIdFor = (sha256: string) => sha256.slice(0, 16)
export const cachePath = (id: string, rel = '') => `${RAW_CACHE_DIR}/${id}${rel ? `/${rel}` : ''}`

export async function readMeta(root: string, id: string): Promise<RawCacheMeta | null> {
  try {
    const parsed = RawCacheMetaSchema.safeParse(JSON.parse(await readFile(join(root, cachePath(id, 'meta.json')), 'utf-8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function readCacheText(root: string, id: string): Promise<string> {
  return readFile(join(root, cachePath(id, 'text.md')), 'utf-8')
}

/** Every valid cache entry, keyed by id. */
/** The cache entry that stands for `file` (its source or an alias): the newest one, since a source changed in place leaves its older caches next to the new one. `metas` is oldest first, as `listMetas` returns it. */
export function metaFor(metas: readonly RawCacheMeta[], file: string): RawCacheMeta | undefined {
  return metas.findLast((m) => m.source === file || m.aliases.includes(file))
}

export async function listMetas(root: string): Promise<RawCacheMeta[]> {
  let ids: string[]
  try {
    ids = await readdir(join(root, RAW_CACHE_DIR))
  } catch {
    return []
  }
  const metas = await Promise.all(ids.map((id) => readMeta(root, id)))
  return metas.filter((m): m is RawCacheMeta => m !== null).sort((a, b) => a.created_at.localeCompare(b.created_at))
}

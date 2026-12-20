import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseClaimFile } from '../fs/frontmatter'
import { readConceptFiles } from '../fs/concepts'
import { listMetas, readCacheText } from '../ingest/cache'
import { parseSession } from '../learning/session-file'
import { searchable } from '../../shared/search-query'
import { MAX_SEARCH_HITS, type SearchHit } from '../../shared/workspace'

const CONTEXT = 40
/** R-DESK-17: the read cache is bounded — at most this many files and characters, least recently used out first. */
export const SEARCH_CACHE_FILES = 200
export const SEARCH_CACHE_CHARS = 32 * 1024 * 1024
/** One read per file until it changes: path → modification time and text, oldest use first. */
const texts = new Map<string, { mtime: number; size: number; text: string }>()
let cachedChars = 0

const keyOf = (root: string, rel: string) => `${root}\u0000${rel}`
const drop = (key: string) => {
  const hit = texts.get(key)
  if (!hit) return
  cachedChars -= hit.text.length
  texts.delete(key)
}

/** Forget what was read in a workspace (it was closed or switched away from), or one file / folder of it (it was deleted). */
export function clearSearchCache(root: string, relPrefix = ''): void {
  const prefix = keyOf(root, relPrefix)
  // The file itself, or what is inside that folder: "claims/a" must not also drop "claims/ab.md".
  const inside = relPrefix === '' ? prefix : `${prefix}/`
  for (const key of [...texts.keys()]) if (key === prefix || key.startsWith(inside)) drop(key)
}

export const searchCacheSize = () => ({ files: texts.size, chars: cachedChars })

async function cached(root: string, rel: string, read: () => Promise<string>): Promise<string> {
  const key = keyOf(root, rel)
  const info = await stat(join(root, rel))
  const mtime = info.mtimeMs
  const hit = texts.get(key)
  if (hit?.mtime === mtime && hit.size === info.size) {
    texts.delete(key)
    texts.set(key, hit)
    return hit.text
  }
  drop(key)
  const text = await read()
  texts.set(key, { mtime, size: info.size, text })
  cachedChars += text.length
  while ((texts.size > SEARCH_CACHE_FILES || cachedChars > SEARCH_CACHE_CHARS) && texts.size > 1) drop(texts.keys().next().value!)
  return text
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase()

/** The first match of `q` in `text`, with some text around it on one line; null when it is not there. */
export function snippet(text: string, q: string): { before: string; match: string; after: string; at: number; from: number } | null {
  // `at` is where it is in the folded text; `from` is where it is in the original, which is what chunk and section offsets refer to.
  // Folding can change the length (e.g. ligatures), so look in the folded text and cut the original at the same offsets only when they agree.
  const lower = fold(text)
  const at = lower.indexOf(q)
  if (at < 0) return null
  let from = at
  let to = at + q.length
  if (lower.length !== text.length) {
    // Folding each character on its own tells where every folded offset came from in the original.
    const origin: number[] = []
    let rebuilt = ''
    let i = 0
    for (const ch of text) {
      const f = fold(ch)
      for (let k = 0; k < f.length; k++) origin.push(i)
      rebuilt += f
      i += ch.length
    }
    origin.push(text.length)
    if (rebuilt === lower) {
      from = origin[at]!
      to = origin[Math.min(at + q.length, origin.length - 1)]!
    } else {
      from = Math.min(at, text.length)
      to = Math.min(from + q.length, text.length)
    }
  }
  const flat = (s: string) => s.replace(/\s+/g, ' ')
  return { before: flat(text.slice(Math.max(0, from - CONTEXT), from)), match: flat(text.slice(from, to)), after: flat(text.slice(to, to + CONTEXT)), at, from }
}

/**
 * R-DESK-17: the first match of `query` in each concept, claim, session and ingested source of the workspace —
 * case-insensitive, any substring (Chinese included) — at most MAX_SEARCH_HITS in all, notes before sources.
 */
export async function searchWorkspace(root: string, query: string): Promise<SearchHit[]> {
  const q = fold(query.trim())
  if (!searchable(q)) return []
  const hits: SearchHit[] = []
  const full = () => hits.length >= MAX_SEARCH_HITS
  const add = (hit: SearchHit) => void (full() || hits.push(hit))

  for (const c of (await readConceptFiles(root)).concepts) {
    const s = snippet(c.body, q) ?? snippet(c.title, q) ?? snippet(c.slug, q)
    if (s) add({ kind: 'concept', id: c.id, title: c.title, slug: c.slug, ...s })
  }
  const claimNames = await readdir(join(root, 'claims')).catch(() => [] as string[])
  for (const name of claimNames.filter((n) => n.endsWith('.md')).sort()) {
    // A file that vanished or is locked for a moment is skipped, not a failed search.
    const text = await cached(root, `claims/${name}`, () => readFile(join(root, 'claims', name), 'utf-8')).catch(() => null)
    if (text === null) continue
    const parsed = parseClaimFile(text)
    if (!parsed.ok) continue
    const s = snippet(parsed.body, q) ?? snippet(parsed.frontmatter.title, q)
    if (s) add({ kind: 'claim', id: parsed.frontmatter.id, title: parsed.frontmatter.title, ...s })
  }
  const sessionNames = await readdir(join(root, 'sessions')).catch(() => [] as string[])
  for (const name of sessionNames.filter((n) => /^sess_.*\.md$/.test(n)).sort().reverse()) {
    const text = await cached(root, `sessions/${name}`, () => readFile(join(root, 'sessions', name), 'utf-8')).catch(() => null)
    if (text === null) continue
    let file
    try {
      file = parseSession(text)
    } catch {
      continue
    }
    const s = snippet(file.messages.map((m) => m.text).join('\n'), q) ?? snippet(file.meta.title, q)
    if (s) add({ kind: 'session', id: file.meta.id, title: file.meta.title, ...s })
  }
  for (const meta of await listMetas(root)) {
    if (full()) break
    const text = await cached(root, `.workbench/raw_cache/${meta.id}/text.md`, () => readCacheText(root, meta.id)).catch(() => '')
    const inText = snippet(text, q)
    const s = inText ?? snippet(meta.title, q)
    if (!s) continue
    // Offsets only mean something inside the text: a title-only hit points at no chunk.
    const chunk = inText && meta.chunks.find((c) => inText.from >= c.start && inText.from < c.end)
    const section = inText && meta.sections.find((x) => inText.from >= x.start && inText.from < x.end)
    add({ kind: 'raw', id: meta.source, title: meta.title, source: meta.source, chunkId: chunk?.id ?? section?.id ?? '', page: chunk?.page ?? null, ...s })
  }
  return hits
}

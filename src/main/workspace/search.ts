import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseClaimFile } from '../fs/frontmatter'
import { readConceptFiles } from '../fs/concepts'
import { listMetas, readCacheText } from '../ingest/cache'
import { parseSession } from '../learning/session-file'
import { MAX_SEARCH_HITS, type SearchHit } from '../../shared/workspace'

const CONTEXT = 40
/** One read per file until it changes: path → modification time and text. */
const texts = new Map<string, { mtime: number; text: string }>()

async function cached(root: string, rel: string, read: () => Promise<string>): Promise<string> {
  const key = `${root}\u0000${rel}`
  const mtime = (await stat(join(root, rel))).mtimeMs
  const hit = texts.get(key)
  if (hit?.mtime === mtime) return hit.text
  const text = await read()
  texts.set(key, { mtime, text })
  return text
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase()

/** The first match of `q` in `text`, with some text around it on one line; null when it is not there. */
export function snippet(text: string, q: string): { before: string; match: string; after: string; at: number } | null {
  // Folding can change the length (e.g. ligatures), so look in the folded text and cut the original at the same offsets only when they agree.
  const lower = fold(text)
  const at = lower.indexOf(q)
  if (at < 0) return null
  const same = lower.length === text.length
  const from = same ? at : Math.min(at, text.length)
  const to = same ? at + q.length : Math.min(from + q.length, text.length)
  const flat = (s: string) => s.replace(/\s+/g, ' ')
  return { before: flat(text.slice(Math.max(0, from - CONTEXT), from)), match: flat(text.slice(from, to)), after: flat(text.slice(to, to + CONTEXT)), at }
}

/**
 * R-DESK-17: the first match of `query` in each concept, claim, session and ingested source of the workspace —
 * case-insensitive, any substring (Chinese included) — at most MAX_SEARCH_HITS in all, notes before sources.
 */
export async function searchWorkspace(root: string, query: string): Promise<SearchHit[]> {
  const q = fold(query.trim())
  if (q.length < 2) return []
  const hits: SearchHit[] = []
  const full = () => hits.length >= MAX_SEARCH_HITS
  const add = (hit: SearchHit) => void (full() || hits.push(hit))

  for (const c of (await readConceptFiles(root)).concepts) {
    const s = snippet(c.body, q)
    if (s) add({ kind: 'concept', id: c.id, title: c.title, slug: c.slug, ...s })
  }
  const claimNames = await readdir(join(root, 'claims')).catch(() => [] as string[])
  for (const name of claimNames.filter((n) => n.endsWith('.md')).sort()) {
    const text = await cached(root, `claims/${name}`, () => readFile(join(root, 'claims', name), 'utf-8'))
    const parsed = parseClaimFile(text)
    if (!parsed.ok) continue
    const s = snippet(parsed.body, q)
    if (s) add({ kind: 'claim', id: parsed.frontmatter.id, title: parsed.frontmatter.title, ...s })
  }
  const sessionNames = await readdir(join(root, 'sessions')).catch(() => [] as string[])
  for (const name of sessionNames.filter((n) => /^sess_.*\.md$/.test(n)).sort().reverse()) {
    const text = await cached(root, `sessions/${name}`, () => readFile(join(root, 'sessions', name), 'utf-8'))
    let file
    try {
      file = parseSession(text)
    } catch {
      continue
    }
    const s = snippet(file.messages.map((m) => m.text).join('\n'), q)
    if (s) add({ kind: 'session', id: file.meta.id, title: file.meta.title, ...s })
  }
  for (const meta of await listMetas(root)) {
    if (full()) break
    const text = await cached(root, `.workbench/raw_cache/${meta.id}/text.md`, () => readCacheText(root, meta.id)).catch(() => '')
    const s = snippet(text, q)
    if (!s) continue
    const chunk = meta.chunks.find((c) => s.at >= c.start && s.at < c.end)
    const section = meta.sections.find((x) => s.at >= x.start && s.at < x.end)
    add({ kind: 'raw', id: meta.source, title: meta.title, source: meta.source, chunkId: chunk?.id ?? section?.id ?? '', page: chunk?.page ?? null, ...s })
  }
  return hits
}

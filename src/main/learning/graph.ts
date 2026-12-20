import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { ChangeSchema, GraphSchema, docSchema, type Outcome, type Note, type Graph } from '../../shared/desktop'
import { loadConceptTree, readConceptFiles } from '../fs/concepts'
import { parseConceptFile, stringifyConcept, updateFrontmatter, splitFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { GRAPH_FILE, VersionConflict, type FileChange, type Writer } from '../fs/writer'
import { slugify } from './slug'
import type { QueueItem } from '../../shared/schema'

export async function readGraph(root: string): Promise<Graph> {
  try {
    return GraphSchema.parse(JSON.parse(await readFile(join(root, GRAPH_FILE), 'utf8')))
  } catch {
    return { nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } }
  }
}
export async function readNote(root: string, id: string): Promise<Note> {
  const node = (await loadConceptTree(root)).nodes.find((n) => n.concept.id === id)
  if (!node) throw new Error('Missing concept')
  const raw = await readFile(join(root, node.concept.file), 'utf8')
  const parsed = parseConceptFile(raw)
  if (!parsed.ok || parsed.frontmatter.id !== id) throw new Error('Invalid concept')
  return docSchema.parse({ ...parsed.frontmatter, body: parsed.body, hash: sha256(raw) })
}
export function wouldCycle(parents: Map<string, string>, id: string, parent: string) {
  const seen = new Set([id])
  while (parent !== 'root') {
    if (seen.has(parent) || !parents.has(parent)) return true
    seen.add(parent)
    parent = parents.get(parent)!
  }
  return false
}
/** A file name for a new concept: its title's slug (`concept` when the title has no letters), and -2, -3 … when that name is taken. */
async function uniqueName(root: string, title: string): Promise<string> {
  const taken = new Set((await readConceptFiles(root)).concepts.map((n) => n.file))
  const base = slugify(title) || 'concept'
  let name = base
  for (let n = 2; taken.has(`concepts/${name}.md`); n++) name = `${base}-${n}`
  return name
}
export async function change(root: string, writer: Writer, input: unknown, queue: QueueItem[]): Promise<Outcome> {
  const parsed = ChangeSchema.safeParse(input)
  if (!parsed.success) return 'invalid'
  const c = parsed.data
  const meta = { actor: 'user' as const, reason: c.kind }
  const now = new Date().toISOString()
  const { nodes } = await loadConceptTree(root)
  const parents = new Map(nodes.map((n) => [n.concept.id, n.concept.parent_id]))
  try {
    if (c.kind === 'graph') {
      const content = JSON.stringify(c.graph)
      if (content !== JSON.stringify(await readGraph(root))) await writer.commit([{ path: GRAPH_FILE, content }], meta)
      return 'ok'
    }
    if (c.kind === 'add') {
      if (c.parent !== 'root' && !parents.has(c.parent)) return 'invalid'
      const content = stringifyConcept(
        { id: 'c_' + ulid(), title: c.title, status: 'blind_spot', parent_id: c.parent, related_raw: c.related_raw ?? [], updated_at: now },
        ''
      )
      await writer.commit([{ path: 'concepts/' + (await uniqueName(root, c.title)) + '.md', content, expected: null }], meta)
      return 'ok'
    }
    const id = c.kind === 'remove' ? c.id : c.note.id
    const path = nodes.find((n) => n.concept.id === id)?.concept.file
    if (!path) return 'conflict'
    if (c.kind === 'remove') {
      if (nodes.some((n) => n.concept.parent_id === id) || queue.some((q) => q.parent_concept_id === id)) return 'referenced'
      const graph = await readGraph(root)
      const tracked = Object.hasOwn(graph.nodes, id)
      delete graph.nodes[id]
      // R-FW-04: no note keeps a prerequisite that points at the one that is going.
      const unlinked: FileChange[] = []
      // Every readable note is looked at, also one the tree left out (a missing parent, a loop); a note that vanished meanwhile is skipped.
      for (const n of (await readConceptFiles(root)).concepts.filter((c) => c.id !== id && c.prereqs?.includes(id))) {
        const current = await readFile(join(root, n.file), 'utf8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : Promise.reject(e)))
        if (current === null) continue
        const parsed = parseConceptFile(current)
        if (!parsed.ok) continue
        unlinked.push({ path: n.file, content: updateFrontmatter(current, { prereqs: (parsed.frontmatter.prereqs ?? []).filter((p) => p !== id), updated_at: now }), expected: sha256(current) })
      }
      await writer.commit(
        [{ path, content: null, expected: c.hash }, ...unlinked, ...(tracked ? [{ path: GRAPH_FILE, content: JSON.stringify(graph) }] : [])],
        meta
      )
      return 'ok'
    }
    const { hash, body, ...fields } = c.note
    fields.related_raw = fields.related_raw.map((value) => value.trim()).filter(Boolean)
    // A parent that is gone is not a loop: it is an invalid choice.
    if (fields.parent_id !== 'root' && !parents.has(fields.parent_id)) return 'invalid'
    if (wouldCycle(parents, id, fields.parent_id)) return 'cycle'
    const current = await readFile(join(root, path), 'utf8')
    if (sha256(current) !== hash) return 'conflict'
    // R-FW-05: changing a node's title, parent, role or prerequisites by hand locks its structure against the automatic framework update; a lock or an unlock on its own is taken as given.
    const before = parseConceptFile(current)
    const was = before.ok ? before.frontmatter : null
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
    const structural = !!was && (was.title !== fields.title || was.parent_id !== fields.parent_id || !same(was.role, fields.role ?? was.role) || !same(was.prereqs, fields.prereqs ?? was.prereqs))
    const locked = structural ? true : (fields.locked ?? was?.locked)
    const patch = Object.fromEntries(Object.entries({ ...fields, locked }).filter(([, v]) => v !== undefined))
    const updated = updateFrontmatter(current, { ...patch, updated_at: now })
    const content = updated.slice(0, updated.length - splitFrontmatter(updated).body.length) + body
    await writer.commit([{ path, content, expected: hash }], meta)
    return 'ok'
  } catch (e) {
    if (e instanceof VersionConflict) return 'conflict'
    throw e
  }
}

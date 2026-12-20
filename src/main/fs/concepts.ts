import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT_PARENT, type ConceptFrontmatter } from '../../shared/schema'
import type { FileProblem } from '../../shared/workspace'
import { parseConceptFile } from './frontmatter'

export interface Concept extends ConceptFrontmatter {
  /** File name without `.md`, used for Obsidian wikilinks. */
  slug: string
  /** Workspace-relative path, e.g. `concepts/kih.md`. */
  file: string
  body: string
}

export interface InvalidFile {
  file: string
  /** English sentence for INDEX.md and logs. */
  reason: string
  /** Structured form the renderer localizes. */
  problem: FileProblem
}

export interface TreeNode {
  concept: Concept
  depth: number
}

export interface ConceptTree {
  /** Depth-first order, siblings sorted by title (R-FS-06). */
  nodes: TreeNode[]
  invalid: InvalidFile[]
}

export const CONCEPTS_DIR = 'concepts'

export async function readConceptFiles(root: string): Promise<{ concepts: Concept[]; invalid: InvalidFile[] }> {
  let names: string[]
  try {
    names = (await readdir(join(root, CONCEPTS_DIR))).filter((n) => n.endsWith('.md')).sort()
  } catch {
    return { concepts: [], invalid: [] }
  }
  const concepts: Concept[] = []
  const invalid: InvalidFile[] = []
  for (const name of names) {
    const file = `${CONCEPTS_DIR}/${name}`
    let text: string
    try {
      text = await readFile(join(root, file), 'utf-8')
    } catch (e) {
      // Removed or locked between the listing and the read: skip it rather than fail the whole refresh; the next one picks it up.
      if (['ENOENT', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) continue
      throw e
    }
    const parsed = parseConceptFile(text)
    if (parsed.ok) concepts.push({ ...parsed.frontmatter, slug: name.slice(0, -3), file, body: parsed.body })
    else invalid.push({ file, reason: parsed.reason, problem: parsed.problem })
  }
  return { concepts, invalid }
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** R-FS-06: build the concept tree, isolating duplicate ids, dangling parents and cycles as invalid files. */
export function buildTree(input: Concept[], invalidIn: InvalidFile[] = []): ConceptTree {
  const invalid = [...invalidIn]
  const byId = new Map<string, Concept>()
  for (const c of [...input].sort((a, b) => a.file.localeCompare(b.file))) {
    const first = byId.get(c.id)
    if (first) invalid.push({ file: c.file, reason: `duplicate id "${c.id}" (also in ${first.file})`, problem: { kind: 'duplicate_id', id: c.id, otherFile: first.file } })
    else byId.set(c.id, c)
  }

  // Walk up each node's ancestry to detect dangling parents and cycles.
  const bad = new Map<string, Omit<InvalidFile, 'file'>>()
  for (const c of byId.values()) {
    const seen = new Set<string>([c.id])
    let cur = c
    while (cur.parent_id !== ROOT_PARENT) {
      const parent = byId.get(cur.parent_id)
      if (!parent) {
        if (cur === c) bad.set(c.id, { reason: `parent_id "${c.parent_id}" does not exist`, problem: { kind: 'missing_parent', parentId: c.parent_id } })
        break
      }
      if (seen.has(parent.id)) {
        if (parent.id === c.id) bad.set(c.id, { reason: 'parent_id forms a cycle', problem: { kind: 'cycle' } })
        break
      }
      seen.add(parent.id)
      cur = parent
    }
  }
  // Descendants of a removed node lose their parent, so drop them as dangling too.
  let changed = true
  while (changed) {
    changed = false
    for (const c of byId.values()) {
      if (!bad.has(c.id) && c.parent_id !== ROOT_PARENT && bad.has(c.parent_id)) {
        bad.set(c.id, { reason: `parent_id "${c.parent_id}" is invalid`, problem: { kind: 'invalid_parent', parentId: c.parent_id } })
        changed = true
      }
    }
  }
  for (const [id, info] of bad) invalid.push({ file: byId.get(id)!.file, ...info })

  const valid = [...byId.values()].filter((c) => !bad.has(c.id))
  const children = new Map<string, Concept[]>()
  for (const c of valid) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c])
  for (const list of children.values()) list.sort((a, b) => collator.compare(a.title, b.title) || a.file.localeCompare(b.file))

  const nodes: TreeNode[] = []
  const visit = (parent: string, depth: number) => {
    for (const c of children.get(parent) ?? []) {
      nodes.push({ concept: c, depth })
      visit(c.id, depth + 1)
    }
  }
  visit(ROOT_PARENT, 0)

  invalid.sort((a, b) => a.file.localeCompare(b.file))
  return { nodes, invalid }
}

export async function loadConceptTree(root: string): Promise<ConceptTree> {
  const { concepts, invalid } = await readConceptFiles(root)
  return buildTree(concepts, invalid)
}
